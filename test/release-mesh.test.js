import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { startServer } from '../src/server.js';
import { createMeshAuth, meshProtocols, MESH_PROTOCOL, MESH_TICKET_TTL_MS } from '../interlock/server/meshAuth.js';

const secret = 'test-key-not-for-deployment'.padEnd(48, '_');
const identity = { userId: 'usr_dibs', teamId: 'ws_team' };

test('signed mesh tickets are bound to identity and expire', () => {
  let now = 1_000;
  const auth = createMeshAuth(secret, { clock: () => now });
  const ticket = auth.issue(identity);
  const offer = meshProtocols(ticket).join(', ');
  assert.deepEqual(auth.fromProtocols(offer), { ...identity, expiresAt: 1_000 + MESH_TICKET_TTL_MS });
  assert.equal(createMeshAuth(secret + 'different').fromProtocols(offer), null);
  assert.equal(auth.fromProtocols(MESH_PROTOCOL), null);
  now += MESH_TICKET_TTL_MS;
  assert.equal(auth.fromProtocols(offer), null);
});

test('production needs a ticket key and hides demo-only endpoints', async (t) => {
  assert.throws(() => startServer({ production: true, meshTicketSecret: '', authToken: 'legacy' }), /MESH_TICKET_SECRET/);
  const dir = await mkdtemp(path.join(tmpdir(), 'interlock-release-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mesh = await startServer({
    host: '127.0.0.1', port: 0, production: true, meshTicketSecret: secret,
    snapshotPath: path.join(dir, 'claims.json'), logger: {},
  });
  t.after(() => mesh.close());

  const url = `ws://127.0.0.1:${mesh.port}/ws`;
  const unsigned = new WebSocket(url);
  await assert.rejects(once(unsigned, 'open'), /401/);

  const signed = new WebSocket(url, meshProtocols(createMeshAuth(secret).issue(identity)));
  t.after(() => signed.terminate());
  const state = await new Promise((resolve, reject) => {
    signed.once('error', reject);
    signed.on('message', (raw) => {
      const payload = JSON.parse(raw);
      if (payload.type === 'state') resolve(payload);
    });
  });
  assert.equal(signed.protocol, MESH_PROTOCOL);
  assert.equal(state.type, 'state');
  assert.equal(state.team_id, identity.teamId);
  assert.ok(state.agents.some((agent) => agent.user_id === identity.userId));

  for (const route of ['/', '/stats']) {
    const response = await fetch(`http://127.0.0.1:${mesh.port}${route}`);
    assert.equal(response.status, 404);
    await response.text();
  }
});
