// scripts/dev.mjs — one command for local development: the Vite dev server on
// :3000 and the identity service on :8787, sharing this terminal's output.
// No extra dependency (no concurrently/wait-on) on purpose.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import dotenv from 'dotenv';
import { describeProviders } from '../server/providers.js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The live-interrupt WebSocket backend lives at the repository root, one level
// above the web console.
const LIVE_ROOT = path.resolve(APP_ROOT, '..');
dotenv.config({ path: [path.join(APP_ROOT, '.env.local'), path.join(APP_ROOT, '.env')], quiet: true });
const IS_WINDOWS = process.platform === 'win32';
const npm = IS_WINDOWS ? 'npm.cmd' : 'npm';

const TAGS = {
  auth: '\x1b[36m[auth]\x1b[0m',
  web: '\x1b[35m[ web]\x1b[0m',
  live: '\x1b[33m[live]\x1b[0m',
};

const children = [];
let shuttingDown = false;

function start(name, args, { cwd = APP_ROOT, env = {} } = {}) {
  const child = spawn(npm, args, {
    cwd,
    shell: IS_WINDOWS, // npm.cmd is a batch shim; Node needs a shell to run it
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });

  const relay = (stream) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) console.log(`${TAGS[name]} ${line}`);
      }
    });
  };
  relay(child.stdout);
  relay(child.stderr);

  child.on('exit', (code) => {
    if (shuttingDown) return;
    console.log(`${TAGS[name]} exited (code ${code ?? 0}) — stopping the other process`);
    shutdown(code ?? 0);
  });

  children.push(child);
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 200);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('[dev] starting identity service (:8787), web app (:3000), and live WS backend (:8090) — Ctrl+C stops all');
// PORT=8090: some Windows machines reserve 8080 (Hyper-V/WinNAT excluded ranges,
// which surfaces as EACCES). 8090 is the console's default proxy target too.
const MESH_TICKET_SECRET = process.env.MESH_TICKET_SECRET || randomBytes(32).toString('hex');
const preview = (process.env.NODE_ENV || 'development') === 'development' &&
  process.env.AUTH_DEMO_MODE !== '0' &&
  !['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_URL_NON_POOLING', 'POSTGRES_PRISMA_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'VITE_LIVE_WS_URL', 'WS_BACKEND_URL', 'AUTH_DATA_DIR'].some((name) => process.env[name]) &&
  !describeProviders().some((provider) => provider.configured);
const previewDir = preview ? mkdtempSync(path.join(tmpdir(), 'interlock-preview-')) : null;
const authEnv = { MESH_TICKET_SECRET, AUTH_HOST: '127.0.0.1', WS_BACKEND_URL: 'ws://127.0.0.1:8090/ws' };
const liveEnv = { MESH_TICKET_SECRET, SCOPES_OPEN: '1', PORT: '8090', HOST: '127.0.0.1' };
if (previewDir) {
  Object.assign(authEnv, {
    AUTH_DEMO_MODE: '1',
    AUTH_DATA_DIR: previewDir,
    AUTH_USERS_FILE: path.join(previewDir, 'users.json'),
    AUTH_WORKSPACES_FILE: path.join(previewDir, 'workspaces.json'),
    AUTH_PAIRING_FILE: path.join(previewDir, 'pairing.json'),
    AUTH_SESSION_SECRET_FILE: path.join(previewDir, 'session-secret'),
    SESSION_SECRET: randomBytes(32).toString('hex'),
  });
  liveEnv.SNAPSHOT_PATH = path.join(previewDir, 'claims.json');
}
start('live', ['start'], { cwd: LIVE_ROOT, env: liveEnv });
start('auth', ['run', 'auth'], { env: authEnv });
start('web', ['run', 'dev', '--', '--strictPort']);
