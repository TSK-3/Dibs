// Run against a disposable local dev:full instance with AUTH_DEMO_MODE=1.
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:3000';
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
