#!/usr/bin/env node
// Interlock terminal launcher. Keep this file dependency-free for downloads.
//
// Joins a workspace's live roster until stopped. Pass --scope to also claim it.
import process from 'node:process';

const args = process.argv.slice(2);
const readArg = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
};
const hasFlag = (flag) => args.includes(flag);

let USER = readArg('--user');
const TEAM = readArg('--team');
const SCOPE = readArg('--scope');
const AUTH_URL = readArg('--auth-url');
const SUMMARY = readArg('--summary') ?? null;
const RATIONALE = readArg('--rationale') ?? 'Declared via scripts/agent.mjs';
const URL_OVERRIDE = readArg('--url');
const CHECK_ONLY = hasFlag('--check');

const usage = () => {
  console.error('usage: node interlock-agent.mjs --team <id> [--auth-url https://host/api/agent/live-ticket | --user <id>] [--url ws://host:port/ws] [--scope <scope> [--summary s] [--rationale r] [--check]]');
};

if ((!AUTH_URL && !USER) || !TEAM || (hasFlag('--auth-url') && !AUTH_URL) || (!SCOPE && (hasFlag('--scope') || CHECK_ONLY)) || (hasFlag('--url') && !URL_OVERRIDE)) {
  usage();
  process.exit(2);
}

async function getPairing() {
  const endpoint = new URL(AUTH_URL);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  if (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) {
    throw new Error('pairing requires HTTPS or a local HTTP endpoint');
  }
  const token = process.env.INTERLOCK_TOKEN;
  if (!token) throw new Error('set INTERLOCK_TOKEN to your workspace pairing token');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`pairing failed (HTTP ${response.status})`);
  const result = await response.json();
  if (result.teamId !== TEAM || typeof result.userId !== 'string' ||
      (result.ticket !== null && typeof result.ticket !== 'string')) {
    throw new Error('pairing did not confirm the requested workspace');
  }
  return result;
}

let ticket;
if (AUTH_URL) {
  try {
    const pairing = await getPairing();
    USER = pairing.userId;
    ticket = pairing.ticket;
  } catch (error) {
    console.error(`[agent] ${error.message}`);
    process.exit(3);
  }
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SCOPE_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,63}$/;
if (!ID_PATTERN.test(USER) || !ID_PATTERN.test(TEAM)) {
  console.error('error: --user and --team must be 1-64 chars: letters, digits, . _ - (start alphanumeric)');
  process.exit(2);
}
const scope = SCOPE?.trim().toLowerCase();
if (SCOPE && !SCOPE_PATTERN.test(scope)) {
  console.error(`error: invalid scope "${scope}" — use lowercase letters, digits, . _ / -`);
  process.exit(2);
}

const base = URL_OVERRIDE ?? process.env.LIVE_WS_URL ?? 'ws://localhost:8090/ws';
const wsUrl = (() => {
  try {
    const url = new URL(base);
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('expected a WebSocket URL');
    url.searchParams.set('user_id', USER);
    url.searchParams.set('team_id', TEAM);
    url.searchParams.set('client', 'cli-agent');
    return url.toString();
  } catch {
    console.error('error: --url must be a valid ws:// or wss:// URL');
    process.exit(2);
  }
})();

const summary = SUMMARY ?? `${USER} is working on ${scope}`;
const dim = (text) => `\x1b[2m${text}\x1b[0m`;
const bold = (text) => `\x1b[1m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const green = (text) => `\x1b[32m${text}\x1b[0m`;

console.log(dim(`[agent] ${USER}@${TEAM} → ${new URL(base).host}${new URL(base).pathname}`));

let ws;
let connected = false;
let settled = false;
const fail = (code, message) => {
  if (!settled) {
    settled = true;
    console.error(red(`[agent] ${message}`));
    try { ws?.close(); } catch { /* ignore */ }
    process.exit(code);
  }
};

if (typeof WebSocket === 'undefined') {
  console.error('error: the terminal agent requires Node.js 22 or newer');
  process.exit(2);
}

let connectTimeout;
let posted = false;

const postIntent = () => {
  ws.send(JSON.stringify({
    type: 'post_intent',
    user_id: USER,
    scope,
    summary,
    rationale: RATIONALE,
    timestamp: Date.now(),
  }));
};

function onMessage(event) {
  let msg;
  try {
    msg = JSON.parse(String(event.data));
  } catch {
    return;
  }
  switch (msg.type) {
    case 'state':
      if (msg.team_id !== TEAM || msg.user_id !== USER) {
        fail(4, 'the fleet returned an unexpected workspace or agent identity');
      }
      if (connected) break;
      connected = true;
      clearTimeout(connectTimeout);
      if (CHECK_ONLY) {
        ws.send(JSON.stringify({ type: 'check_intent', user_id: USER, scope }));
      } else {
        console.log(green(`[agent] Connected to fleet as ${USER} in ${TEAM} (Ctrl+C to disconnect)`));
        if (scope && !posted) {
          postIntent();
          posted = true;
        }
      }
      break;
    case 'ack':
      console.log(green(`[agent] holding the claim on "${msg.scope}" (Ctrl+C to release)`));
      break;
    case 'scope_status':
      console.log(
        msg.available
          ? green(`[agent] "${scope}" is free — nobody holds it`)
          : red(`[agent] "${scope}" is held by: ${(msg.claimed_by_others ?? []).join(', ')}`),
      );
      settleAndClose(0);
      break;
    case 'interrupt':
      console.log(bold(red(`[agent] INTERRUPT from ${msg.from_user}: ${msg.message}`)));
      console.log(dim(`        their intent: ${msg.summary ?? '(no summary)'}`));
      break;
    case 'complete_ack':
      console.log(dim(`[agent] release: ${msg.status}`));
      break;
    case 'claim_expired':
      console.log(dim('[agent] claim expired server-side'));
      break;
    case 'error':
      fail(4, `backend said ${msg.code}: ${msg.message}`);
      break;
    default:
      break;
  }
};

function connect() {
  connected = false;
  connectTimeout = setTimeout(() => fail(3, 'the fleet did not confirm the connection'), 7000);
  try {
    ws = new WebSocket(wsUrl, ticket ? ['interlock.v1', `il-ticket.${ticket}`] : undefined);
  } catch (error) {
    clearTimeout(connectTimeout);
    return fail(3, `cannot open socket: ${error.message}`);
  }
  ws.onmessage = onMessage;
  ws.onclose = async (event) => {
    clearTimeout(connectTimeout);
    connected = false;
    if (settled) return;
    if (!AUTH_URL || event.code !== 4001) return fail(3, `connection closed (code ${event.code})`);
    try {
      const pairing = await getPairing();
      if (pairing.userId !== USER) throw new Error('agent identity changed');
      ticket = pairing.ticket;
      if (!settled) connect();
    } catch (error) {
      fail(3, `could not renew fleet lease: ${error.message}`);
    }
  };
}

let exiting = false;
function settleAndClose(code) {
  if (exiting) return;
  exiting = true;
  settled = true;
  try { ws.close(1000, 'done'); } catch { /* ignore */ }
  setTimeout(() => process.exit(code), 100);
}

process.on('SIGINT', () => {
  if (CHECK_ONLY || !scope || !connected || ws?.readyState !== WebSocket.OPEN) return settleAndClose(0);
  console.log(dim('\n[agent] releasing the claim…'));
  ws.send(JSON.stringify({ type: 'complete_intent', user_id: USER, scope }));
  setTimeout(() => settleAndClose(0), 100);
});

connect();
