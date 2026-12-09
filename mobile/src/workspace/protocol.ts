export interface Pairing {
  version: 1;
  origin: string;
  token: string;
}

export interface LiveTicket {
  userId: string;
  teamId: string;
  workspaceName: string;
  wsUrl: string;
  ticket: string;
}

export interface Intent {
  scope: string;
  summary: string;
  rationale: string;
}

export interface Claim extends Intent {
  user_id: string;
}

const loopback = (hostname: string) => ['localhost', '127.0.0.1', '10.0.2.2', '[::1]'].includes(hostname);
const id = '[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}';
const mobileKey = new RegExp(`^ilm_~(${id})~(${id})~[a-zA-Z0-9_-]{43}$`);
const signedTicket = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;

export function parsePairing(raw: string, allowDev = false): Pairing {
  if (raw.length > 2048) throw new Error('That phone key is too long.');
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1 || typeof value.origin !== 'string' || typeof value.token !== 'string' || !mobileKey.test(value.token)) throw new Error();
    const url = new URL(value.origin);
    if (url.protocol !== 'https:' && !(allowDev && url.protocol === 'http:' && loopback(url.hostname))) throw new Error();
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    return { version: 1, origin: url.origin, token: value.token };
  } catch {
    throw new Error('Paste the complete phone key from a trusted Interlock web dashboard.');
  }
}

export function parseLiveTicket(value: any, pairing: Pairing, allowDev = false): LiveTicket {
  const [_, userId, teamId] = mobileKey.exec(pairing.token) ?? [];
  if (!userId || value?.ok !== true || value.userId !== userId || value.teamId !== teamId ||
      typeof value.workspaceName !== 'string' || value.workspaceName.length > 64 ||
      typeof value.wsUrl !== 'string' || value.wsUrl.length > 512 ||
      typeof value.ticket !== 'string' || value.ticket.length > 1024 || !signedTicket.test(value.ticket)) {
    throw new Error('The server returned an invalid workspace connection.');
  }
  const url = new URL(value.wsUrl);
  if ((url.protocol !== 'wss:' && !(allowDev && url.protocol === 'ws:' && loopback(url.hostname))) ||
      url.username || url.password || url.hash || url.search) throw new Error('The workspace requires a secure WebSocket.');
  url.searchParams.set('client', 'mobile');
  return { userId, teamId, workspaceName: value.workspaceName, wsUrl: url.toString(), ticket: value.ticket };
}

export function socketProtocols(ticket: string): string[] {
  return ['interlock.v1', `il-ticket.${ticket}`];
}

export function parseClaims(value: unknown): Claim[] {
  if (!Array.isArray(value)) return [];
  return value.filter((claim): claim is Claim => claim && typeof claim.user_id === 'string' &&
    typeof claim.scope === 'string' && typeof claim.summary === 'string' && typeof claim.rationale === 'string');
}

export function normalizeIntent(draft: Intent): Intent {
  const scope = draft.scope.trim().toLowerCase();
  const summary = draft.summary.trim();
  const rationale = draft.rationale.trim();
  if (!scope || scope.length > 64 || !summary || summary.length > 512 || rationale.length > 512) {
    throw new Error('Enter a scope (up to 64 characters) and a summary (up to 512).');
  }
  return { scope, summary, rationale };
}
