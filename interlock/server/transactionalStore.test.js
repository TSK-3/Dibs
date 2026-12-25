import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTransactionalPostgresStores,
  postgresConnectionStringFromEnv,
  TRANSACTIONAL_SCHEMA_SQL,
} from './transactionalStore.js';
import { hashInviteCode } from './workspaces.js';

// A deliberately small pg fake. It checks the SQL transaction boundary while
// retaining enough rows to exercise the public adapter contract without a
// Docker/Postgres prerequisite in CI.
function fakePool() {
  const users = new Map();
  const workspaces = new Map();
  const pairings = new Map();
  const mobile = new Map();
  const log = [];
  let migrated = false;
  const key = (a, b) => `${a}~${b}`;
  const rowsForWorkspaceCode = (hash) => [...workspaces.values()]
    .filter((row) => row.inviteCodeHash === hash).map((row) => ({ record: row.record }));

  const query = async (statement, params = []) => {
    const sql = statement.replace(/\s+/g, ' ').trim().toLowerCase();
    log.push({ sql, params });
    if (sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('select pg_advisory')) return { rows: [] };
    if (statement === TRANSACTIONAL_SCHEMA_SQL) return { rows: [] };
    if (sql.startsWith('select to_regclass')) return { rows: [{ relation: null }] };
    if (sql.startsWith('select version from interlock_schema_migrations')) return { rows: migrated ? [{ version: params[0] }] : [] };
    if (sql.startsWith('insert into interlock_schema_migrations')) { migrated = true; return { rows: [] }; }
    if (sql.startsWith('select name, snapshot from interlock_snapshots')) return { rows: [] };

    if (sql.startsWith('select record from interlock_users where id')) {
      const record = users.get(params[0]); return { rows: record ? [{ record }] : [] };
    }
    if (sql.startsWith('select record from interlock_users where provider')) {
      const record = [...users.values()].find((entry) => entry.provider === params[0] && entry.providerId === params[1]);
      return { rows: record ? [{ record }] : [] };
    }
    if (sql.startsWith('insert into interlock_users')) {
      if (users.has(params[0])) { const error = new Error('duplicate'); error.code = '23505'; throw error; }
      users.set(params[0], JSON.parse(params[3])); return { rows: [] };
    }
    if (sql.startsWith('update interlock_users')) { users.set(params[0], JSON.parse(params[3])); return { rows: [] }; }
    if (sql.startsWith('select count(*)::int as count from interlock_users')) return { rows: [{ count: users.size }] };

    if (sql.startsWith('select record from interlock_workspaces where id')) {
      const row = workspaces.get(params[0]); return { rows: row ? [{ record: row.record }] : [] };
    }
    if (sql === 'select record from interlock_workspaces') return { rows: [...workspaces.values()].map((row) => ({ record: row.record })) };
    if (sql.startsWith('select record from interlock_workspaces where invite_code_hash')) return { rows: rowsForWorkspaceCode(params[0]) };
    if (sql.startsWith('insert into interlock_workspaces')) {
      if ([...workspaces.values()].some((row) => row.inviteCodeHash === params[2])) { const error = new Error('duplicate invite'); error.code = '23505'; throw error; }
      workspaces.set(params[0], { ownerUserId: params[1], inviteCodeHash: params[2], record: JSON.parse(params[3]) }); return { rows: [] };
    }
    if (sql.startsWith('update interlock_workspaces set record')) {
      const existing = workspaces.get(params[0]); existing.record = JSON.parse(params[1]); return { rows: [] };
    }
    if (sql.startsWith('update interlock_workspaces set invite_code_hash')) {
      const existing = workspaces.get(params[0]);
      if ([...workspaces.entries()].some(([id, row]) => id !== params[0] && row.inviteCodeHash === params[1])) { const error = new Error('duplicate invite'); error.code = '23505'; throw error; }
      existing.inviteCodeHash = params[1]; existing.record = JSON.parse(params[2]); return { rows: [] };
    }
    if (sql.startsWith('delete from interlock_workspaces')) { workspaces.delete(params[0]); return { rows: [] }; }

    if (sql.startsWith('select record from interlock_agent_pairings where token_hash')) {
      const row = [...pairings.values()].find((entry) => entry.tokenHash === params[0]); return { rows: row ? [{ record: row.record }] : [] };
    }
    if (sql.startsWith('select record from interlock_agent_pairings where user_id')) {
      const row = pairings.get(key(params[0], params[1])); return { rows: row ? [{ record: row.record }] : [] };
    }
    if (sql.startsWith('insert into interlock_agent_pairings') && sql.includes('do nothing')) {
      const existing = pairings.get(key(params[0], params[1]));
      if (existing) return { rows: [] };
      const record = JSON.parse(params[3]); pairings.set(key(params[0], params[1]), { tokenHash: params[2], record }); return { rows: [{ record }] };
    }
    if (sql.startsWith('insert into interlock_agent_pairings')) {
      const record = JSON.parse(params[3]); pairings.set(key(params[0], params[1]), { tokenHash: params[2], record }); return { rows: [] };
    }
    if (sql.startsWith('delete from interlock_agent_pairings')) {
      for (const [id, row] of pairings) if (row.record.team_id === params[0]) pairings.delete(id);
      return { rows: [] };
    }
    if (sql.startsWith('select count(*)::int as count from interlock_agent_pairings')) return { rows: [{ count: pairings.size }] };

    if (sql.startsWith('insert into interlock_mobile_pairings')) {
      mobile.set(key(params[0], params[1]), { token_hash: params[2] ?? null, expires_at: params[3] ?? 0 }); return { rows: [] };
    }
    if (sql.startsWith('select token_hash, expires_at from interlock_mobile_pairings')) {
      const row = mobile.get(key(params[0], params[1])); return { rows: row ? [row] : [] };
    }
    if (sql.startsWith('delete from interlock_mobile_pairings')) {
      for (const [id, row] of mobile) if (id.endsWith(`~${params[0]}`)) mobile.delete(id);
      return { rows: [] };
    }
    throw new Error(`Fake pool did not recognize SQL: ${sql}`);
  };
  return {
    log,
    query,
    async connect() { return { query, release() {} }; },
  };
}

const owner = { id: 'usr_owner', provider: 'github', name: 'Owner', username: 'owner', avatarUrl: null };
const member = { id: 'usr_member', provider: 'github', name: 'Member', username: 'member', avatarUrl: null };

test('transactional schema uses a migration lock and unique hashes', async () => {
  const pool = fakePool();
  await createTransactionalPostgresStores({ pool, encryptionKey: 'x'.repeat(48), logger: { info() {} } });
  assert.ok(pool.log.some(({ sql }) => sql.startsWith('select pg_advisory_xact_lock')));
  assert.ok(pool.log.some(({ sql }) => sql === 'begin'));
  assert.match(TRANSACTIONAL_SCHEMA_SQL, /invite_code_hash char\(64\) not null unique/i);
  assert.match(TRANSACTIONAL_SCHEMA_SQL, /token_hash char\(64\) not null unique/i);
});

test('workspace join is row-locked, idempotent, and exposes fresh membership', async () => {
  const pool = fakePool();
  const stores = await createTransactionalPostgresStores({ pool, encryptionKey: 'x'.repeat(48), logger: { info() {} } });
  const created = await stores.workspaces.create({
    owner,
    name: 'Transactional team',
    repo: { fullName: 'octocat/interlock', private: false, defaultBranch: 'main', htmlUrl: null },
  });
  const joined = await stores.workspaces.join(created.inviteCode, member);
  assert.equal(joined.ok, true);
  assert.equal(joined.workspace.members.length, 2);
  assert.equal((await stores.workspaces.join(created.inviteCode, member)).workspace.members.length, 2);
  assert.equal((await stores.workspaces.get(created.workspace.id)).members.length, 2);
  assert.ok(pool.log.some(({ sql }) => sql.includes('interlock_workspaces where invite_code_hash = $1 for update')));
  assert.equal(await stores.workspaces.findByCode(created.inviteCode).then((workspace) => workspace.id), created.workspace.id);
  assert.equal(hashInviteCode(created.inviteCode).length, 64);
});

test('agent and phone rotations invalidate old credentials without snapshot writes', async () => {
  const pool = fakePool();
  const stores = await createTransactionalPostgresStores({ pool, encryptionKey: 'x'.repeat(48), logger: { info() {} } });
  const first = await stores.pairings.issue(owner.id, 'wsp_one');
  assert.equal((await stores.pairings.resolve(first.token)).team_id, 'wsp_one');
  const rotated = await stores.pairings.rotate(owner.id, 'wsp_one');
  assert.equal(await stores.pairings.resolve(first.token), null);
  assert.equal((await stores.pairings.resolve(rotated.token)).user_id, owner.id);
  const phone = await stores.mobilePairings.issue(owner.id, 'wsp_one');
  assert.deepEqual(await stores.mobilePairings.resolve(phone.token), { userId: owner.id, teamId: 'wsp_one' });
  await stores.mobilePairings.revoke(owner.id, 'wsp_one');
  assert.equal(await stores.mobilePairings.resolve(phone.token), null);
  assert.equal(pool.log.some(({ sql }) => sql.includes('interlock_snapshots')), true, 'only the one-time legacy migration may read snapshots');
});

test('Postgres URL selection prefers the runtime URL', () => {
  assert.equal(postgresConnectionStringFromEnv({}), '');
  assert.equal(
    postgresConnectionStringFromEnv({ POSTGRES_URL: 'postgres://fallback', POSTGRES_URL_NON_POOLING: 'postgres://preferred?sslmode=require' }),
    'postgres://fallback',
  );
});
