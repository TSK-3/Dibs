import assert from 'node:assert/strict';
import test from 'node:test';
import { createMobilePairingStore, resolveMobileWsUrl } from './mobilePairing.js';

test('durable phone keys are hashed, scoped, expire and revoke across instances', async () => {
  const records = new Map();
  const durable = {
    async load(key) { return records.get(key) ?? null; },
    async save(key, value) { records.set(key, structuredClone(value)); return true; },
  };
  let now = 0;
  const clock = () => now;
  const web = createMobilePairingStore({ durable, clock });
  const api = createMobilePairingStore({ durable, clock });
  const first = await web.issue('usr_alice', 'wsp_a');
  const second = await web.issue('usr_alice', 'wsp_b');
  assert.equal(JSON.stringify([...records.values()]).includes(first.token), false);
  assert.deepEqual(await api.resolve(first.token), { userId: 'usr_alice', teamId: 'wsp_a' });
  await web.revoke('usr_alice', 'wsp_a');
  assert.equal(await api.resolve(first.token), null);
  assert.deepEqual(await api.resolve(second.token), { userId: 'usr_alice', teamId: 'wsp_b' });
  now = second.expiresAt;
  assert.equal(await api.resolve(second.token), null);
});

test('phone pairing fails when durable storage cannot commit', async () => {
  const store = createMobilePairingStore({ durable: { async save() { return false; } } });
  await assert.rejects(store.issue('usr_alice', 'wsp_a'), /storage write failed/);
  await assert.rejects(store.revoke('usr_alice', 'wsp_a'), /storage write failed/);
});

test('public mobile endpoints must be secure and contain no credentials', () => {
  assert.equal(resolveMobileWsUrl('ws://127.0.0.1:123/ws', { production: true }), null);
  assert.equal(resolveMobileWsUrl('wss://secret@mesh.example/ws'), null);
  assert.equal(resolveMobileWsUrl('wss://mesh.example/ws?token=secret'), null);
  assert.equal(resolveMobileWsUrl('wss://mesh.example/ws'), 'wss://mesh.example/ws');
});
