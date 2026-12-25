import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createTransactionalPostgresStores } from './transactionalStore.js';

const connectionString = process.env.INTERLOCK_TEST_DATABASE_URL;
test('independent PostgreSQL instances retain concurrent joins and enforce pairing revocation across restart', {
  skip: !connectionString,
}, async (t) => {
  const options = { connectionString, encryptionKey: randomUUID() };
  const a = await createTransactionalPostgresStores(options);
  t.after(() => a.close());
  const b = await createTransactionalPostgresStores(options);
  const profile = () => ({ provider: 'github', providerId: randomUUID(), name: 'Integration test' });
  const owner = await a.users.upsertFromProfile(profile());
  const members = await Promise.all([a.users.upsertFromProfile(profile()), b.users.upsertFromProfile(profile())]);
  const { workspace, inviteCode } = await a.workspaces.create({ owner, name: 'Integration test', repo: { fullName: 'qa/test' } });
  try {
    const joins = await Promise.all([a.workspaces.join(inviteCode, members[0]), b.workspaces.join(inviteCode, members[1])]);
    assert.ok(joins.every((join) => join.ok));
    const phone = await a.mobilePairings.issue(owner.id, workspace.id);
    const agent = await a.pairings.issue(owner.id, workspace.id);
    await b.close();
    const restarted = await createTransactionalPostgresStores(options);
    try {
      assert.equal((await restarted.workspaces.get(workspace.id)).members.length, 3);
      assert.equal((await restarted.mobilePairings.resolve(phone.token)).userId, owner.id);
      await restarted.mobilePairings.revoke(owner.id, workspace.id);
      assert.equal(await a.mobilePairings.resolve(phone.token), null);
      await restarted.pairings.rotate(owner.id, workspace.id);
      assert.equal(await a.pairings.resolve(agent.token), null);
    } finally {
      await restarted.close();
    }
  } finally {
    await a.workspaces.remove(workspace.id, owner.id);
  }
});
