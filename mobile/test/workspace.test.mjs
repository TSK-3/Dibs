import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeIntent, parseLiveTicket, parsePairing, socketProtocols } from '../src/workspace/protocol.ts';

const token = 'ilm_~usr_test~wsp_test~' + 'x'.repeat(43);
const raw = (origin) => JSON.stringify({ version: 1, origin, token });
const pairing = parsePairing(raw('https://interlock.example'));
const valid = { ok: true, userId: 'usr_test', teamId: 'wsp_test', workspaceName: 'Test', wsUrl: 'wss://mesh.example/ws', ticket: 'v1.e30.' + 'y'.repeat(43) };

test('release pairing rejects cleartext, credentials and origins with paths', () => {
  assert.equal(pairing.origin, 'https://interlock.example');
  for (const value of ['http://interlock.example', 'https://me:pass@interlock.example', 'https://interlock.example/api', 'https://interlock.example/?x=1']) {
    assert.throws(() => parsePairing(raw(value)));
  }
  assert.equal(parsePairing(raw('http://10.0.2.2:3000'), true).origin, 'http://10.0.2.2:3000');
});

test('ticket parser binds the response to paired identity and fails closed on insecure endpoints', () => {
  assert.equal(parseLiveTicket(valid, pairing).wsUrl, 'wss://mesh.example/ws?client=mobile');
  assert.deepEqual(socketProtocols(valid.ticket), ['interlock.v1', `il-ticket.${valid.ticket}`]);
  assert.throws(() => parseLiveTicket({ ...valid, teamId: 'wsp_other' }, pairing));
  assert.throws(() => parseLiveTicket({ ...valid, wsUrl: 'ws://mesh.example/ws' }, pairing));
  assert.throws(() => parseLiveTicket({ ...valid, wsUrl: 'wss://mesh.example/ws?token=secret' }, pairing));
});

test('typed or locally extracted drafts normalize without posting automatically', () => {
  assert.deepEqual(normalizeIntent({ scope: ' API ', summary: ' Work ', rationale: '' }), { scope: 'api', summary: 'Work', rationale: '' });
  assert.throws(() => normalizeIntent({ scope: '', summary: 'Work', rationale: '' }));
});
