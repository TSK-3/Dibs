// Run against a disposable local dev:full instance with AUTH_DEMO_MODE=1.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const isolated = process.argv.includes('--isolated');
async function runSmoke(origin) {
const request = (path, options = {}) => fetch(origin + path, { redirect: 'manual', ...options });
const homepage = await request('/');
assert.equal(homepage.status, 200);
assert.match(await homepage.text(), /Interlock/i);
const signIn = await request('/api/auth/demo/start');
assert.equal(signIn.status, 302);
const cookie = signIn.headers.getSetCookie().find((header) => header.startsWith('il_session='))?.split(';')[0];
assert.ok(cookie);
const browser = (path, method = 'GET', body) => request(path, {
  method, headers: { cookie, 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
assert.equal((await browser('/api/auth/me')).status, 200);
const created = await browser('/api/workspaces', 'POST', { name: 'Workspace smoke', repo: { fullName: 'local/smoke' } });
assert.equal(created.status, 201);
const { workspace } = await created.json();
const base = '/api/workspaces/' + workspace.id;
try {
  const browserTicket = await browser(base + '/live-ticket');
  assert.equal(browserTicket.status, 200);
  assert.ok((await browserTicket.json()).ticket);
  const phone = await browser(base + '/mobile-pairing', 'POST');
  assert.equal(phone.status, 201);
  const { token } = await phone.json();
  const mint = () => request('/api/mobile/live-ticket', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await mint()).status, 200);
  assert.equal((await browser(base + '/mobile-pairing', 'DELETE')).status, 200);
  assert.equal((await mint()).status, 401);
} finally {
  assert.equal((await browser(base, 'DELETE')).status, 200);
}
console.log('PASS: web entry, demo session, workspace creation, signed browser ticket, and phone pairing/revocation');
}

if (!isolated) {
  await runSmoke('http://127.0.0.1:3000');
} else {
  const { createServer } = await import('vite');
  const { createApp } = await import('../server/app.js');
  const { loadConfig } = await import('../server/config.js');
  const dir = await mkdtemp(join(tmpdir(), 'interlock-workspace-smoke-'));
  const config = loadConfig({
    dataDir: dir, usersFile: join(dir, 'users.json'), pairingFile: join(dir, 'pairing.json'),
    serveStatic: false, wsBackendUrl: 'ws://127.0.0.1:8090/ws',
    meshTicketSecret: randomBytes(32).toString('hex'),
  });
  const app = createApp({ config, env: { AUTH_DEMO_MODE: '1' }, sessionSecret: randomBytes(32).toString('hex') });
  const api = app.listen(0, '127.0.0.1');
  let web;
  try {
    await new Promise((resolve, reject) => api.once('listening', resolve).once('error', reject));
    process.env.AUTH_SERVER_URL = `http://127.0.0.1:${api.address().port}`;
    web = await createServer({ server: { host: '127.0.0.1', port: 0 } });
    await web.listen();
    await runSmoke(`http://127.0.0.1:${web.httpServer.address().port}`);
  } finally {
    await web?.close();
    api.closeAllConnections();
    await new Promise((resolve) => api.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}
