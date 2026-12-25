// Transactional PostgreSQL persistence for Interlock.
//
// The file-backed and Upstash snapshot stores remain useful for local single
// process development. They are deliberately not used by this adapter: every
// authorization read and every mutation goes to Postgres so two warm API
// instances cannot overwrite each other's full in-memory snapshots.
import crypto from 'node:crypto';
import pg from 'pg';
import { decryptSecret, encryptSecret, isSealed } from './secretbox.js';
import { userIdFor } from './users.js';
import {
  generateInviteCode,
  hashInviteCode,
  inviteCodesMatch,
  publicMember,
  workspaceId,
} from './workspaces.js';
import {
  PAIRING_TOKEN_PREFIX,
  generatePairingToken,
  hashPairingToken,
  pairingTokensMatch,
} from './pairing.js';

const { Pool } = pg;

const ID = '[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}';
const ID_PATTERN = new RegExp(`^${ID}$`);
const MOBILE_TOKEN_PATTERN = new RegExp(`^ilm_~(${ID})~(${ID})~[a-zA-Z0-9_-]{43}$`);
const MOBILE_PAIRING_TTL_MS = 30 * 24 * 60 * 60_000;
const MIGRATION_VERSION = '2026-12-21-transactional-v1';
const ADVISORY_LOCK = 481_372_911;

/**
 * This is also checked into migrations/001_transactional_postgres.sql for
 * operators that run migrations outside the service. The runtime migration is
 * intentional: a fresh serverless deployment must not serve a request before
 * its durable schema exists.
 */
export const TRANSACTIONAL_SCHEMA_SQL = `
  create table if not exists interlock_schema_migrations (
    version text primary key,
    applied_at timestamptz not null default now()
  );

  create table if not exists interlock_users (
    id text primary key,
    provider text not null,
    provider_id text not null,
    record jsonb not null,
    updated_at timestamptz not null default now(),
    unique (provider, provider_id)
  );

  create table if not exists interlock_workspaces (
    id text primary key,
    owner_user_id text not null,
    invite_code_hash char(64) not null unique,
    record jsonb not null,
    updated_at timestamptz not null default now()
  );
  create index if not exists interlock_workspaces_owner_idx
    on interlock_workspaces (owner_user_id);

  create table if not exists interlock_agent_pairings (
    user_id text not null,
    team_id text not null,
    token_hash char(64) not null unique,
    record jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, team_id)
  );
  create index if not exists interlock_agent_pairings_token_idx
    on interlock_agent_pairings (token_hash);

  create table if not exists interlock_mobile_pairings (
    user_id text not null,
    team_id text not null,
    token_hash char(64),
    expires_at bigint not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, team_id)
  );
  create unique index if not exists interlock_mobile_pairings_token_idx
    on interlock_mobile_pairings (token_hash) where token_hash is not null;
`;

const rowJson = (value) => {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
};

const cloneRecord = (record) => JSON.parse(JSON.stringify(record));

const publicWorkspace = (record) => {
  if (!record) return record;
  const { inviteCodeHash, ...publicRecord } = record;
  return publicRecord;
};

const isMember = (record, userId) => Boolean(
  record && (record.ownerUserId === userId || record.members?.some((member) => member.userId === userId)),
);

const describePairing = (record) => record && ({
  createdAt: record.createdAt,
  rotatedAt: record.rotatedAt,
  lastUsedAt: record.lastUsedAt,
});

const hashMobileToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const isRetryable = (error) => ['40001', '40P01', '23505'].includes(error?.code);

function normalizeConnectionString(rawConnectionString) {
  return typeof rawConnectionString === 'string'
    ? rawConnectionString.trim()
    : '';
}

export function postgresConnectionStringFromEnv(env = process.env) {
  return normalizeConnectionString(env.DATABASE_URL || env.POSTGRES_URL || env.POSTGRES_URL_NON_POOLING || env.POSTGRES_PRISMA_URL);
}

/** Return no adapter until a Postgres connection string has been configured. */
export async function transactionalPostgresStoresFromEnv(env = process.env, options = {}) {
  const connectionString = postgresConnectionStringFromEnv(env);
  if (!connectionString) return null;
  return createTransactionalPostgresStores({ connectionString, ...options });
}

/**
 * A source-of-truth Postgres store bundle. All methods are asynchronous. The
 * public interfaces intentionally parallel UserStore, WorkspaceStore,
 * PairingStore, and createMobilePairingStore so app.js can select this bundle
 * without forcing local development to run a database.
 */
export async function createTransactionalPostgresStores({
  connectionString,
  pool: suppliedPool,
  logger = console,
  encryptionKey = null,
  clock = Date.now,
  importLegacy = false,
} = {}) {
  if (!connectionString && !suppliedPool) throw new Error('a PostgreSQL connection string is required');
  const url = suppliedPool ? null : new URL(connectionString);
  const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const disableTls = local && url.searchParams.get('sslmode') === 'disable';
  if (url) {
    for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(key);
  }
  const pool = suppliedPool ?? new Pool({
    connectionString: url.toString(),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 3_000,
    ssl: disableTls ? false : { rejectUnauthorized: true },
  });

  const seal = (value) => (encryptionKey ? encryptSecret(value, encryptionKey) : value);
  const open = (value) => {
    if (typeof value !== 'string') return null;
    if (isSealed(value)) return encryptionKey ? decryptSecret(value, encryptionKey) : null;
    return encryptionKey ? null : value;
  };

  const transaction = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* retain original error */ }
      throw error;
    } finally {
      client.release?.();
    }
  };

  const retriedTransaction = async (fn, attempts = 6) => {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await transaction(fn);
      } catch (error) {
        lastError = error;
        if (!isRetryable(error) || attempt === attempts - 1) throw error;
      }
    }
    throw lastError;
  };

  // Import legacy snapshot rows once, without overwriting records that were
  // already written by a transactional deployment. An advisory transaction
  // lock makes concurrent cold starts serialize this migration safely.
  const importLegacySnapshots = async (client) => {
    const result = await client.query(
        "select name, snapshot from interlock_snapshots where name = any($1::text[]) or name like $2",
        [['users', 'workspaces', 'pairings'], 'mobile-pair-%'],
    );
    for (const row of result.rows ?? []) {
      const snapshot = rowJson(row.snapshot);
      if (!snapshot) continue;
      if (row.name === 'users') {
        for (const user of Object.values(snapshot.users ?? {})) {
          if (!user || typeof user !== 'object' || !user.id || !user.provider || !user.providerId) continue;
          await client.query(
            `insert into interlock_users (id, provider, provider_id, record)
             values ($1, $2, $3, $4::jsonb) on conflict (id) do nothing`,
            [user.id, user.provider, String(user.providerId), JSON.stringify(user)],
          );
        }
      } else if (row.name === 'workspaces') {
        for (const workspace of Object.values(snapshot.workspaces ?? {})) {
          if (!workspace || typeof workspace !== 'object' || !workspace.id || !workspace.ownerUserId || !workspace.inviteCodeHash) continue;
          await client.query(
            `insert into interlock_workspaces (id, owner_user_id, invite_code_hash, record)
             values ($1, $2, $3, $4::jsonb) on conflict (id) do nothing`,
            [workspace.id, workspace.ownerUserId, workspace.inviteCodeHash, JSON.stringify(workspace)],
          );
        }
      } else if (row.name === 'pairings') {
        for (const [tokenHash, pairing] of Object.entries(snapshot.pairings ?? {})) {
          if (!pairing || typeof pairing !== 'object' || !pairing.user_id || !pairing.team_id || !pairing.sealedToken) continue;
          await client.query(
            `insert into interlock_agent_pairings (user_id, team_id, token_hash, record)
             values ($1, $2, $3, $4::jsonb) on conflict do nothing`,
            [pairing.user_id, pairing.team_id, tokenHash, JSON.stringify(pairing)],
          );
        }
      } else if (row.name.startsWith('mobile-pair-')) {
        const ids = row.name.slice('mobile-pair-'.length).split('~');
        const [userId, teamId] = ids;
        if (!ID_PATTERN.test(userId ?? '') || !ID_PATTERN.test(teamId ?? '') ||
            typeof snapshot.hash !== 'string' || !Number.isSafeInteger(snapshot.expiresAt)) continue;
        await client.query(
          `insert into interlock_mobile_pairings (user_id, team_id, token_hash, expires_at)
           values ($1, $2, $3, $4) on conflict (user_id, team_id) do nothing`,
          [userId, teamId, snapshot.hash, snapshot.expiresAt],
        );
      }
    }
  };

  let schemaReady;
  const ensureSchema = async () => {
    if (!schemaReady) {
      schemaReady = transaction(async (client) => {
        await client.query('select pg_advisory_xact_lock($1)', [ADVISORY_LOCK]);
        await client.query(TRANSACTIONAL_SCHEMA_SQL);
        const applied = await client.query(
          'select version from interlock_schema_migrations where version = $1', [MIGRATION_VERSION],
        );
        if (!applied.rows?.length) {
          const legacy = await client.query("select to_regclass('interlock_snapshots') as relation");
          if (legacy.rows[0]?.relation) {
            const existing = await client.query('select 1 from interlock_snapshots limit 1');
            if (existing.rows.length && !importLegacy) {
              throw new Error('Legacy PostgreSQL snapshots require an explicit migration before startup');
            }
            if (existing.rows.length) await importLegacySnapshots(client);
          }
          await client.query('insert into interlock_schema_migrations (version) values ($1)', [MIGRATION_VERSION]);
          logger.info?.('[postgres-transactional] initialized workspace storage');
        }
      }).catch((error) => {
        schemaReady = undefined;
        throw error;
      });
    }
    await schemaReady;
  };

  const query = async (...args) => {
    await ensureSchema();
    return pool.query(...args);
  };
  const transactional = async (fn, attempts) => {
    await ensureSchema();
    return retriedTransaction(fn, attempts);
  };

  const users = {
    async get(userId) {
      const result = await query('select record from interlock_users where id = $1', [userId]);
      return rowJson(result.rows?.[0]?.record);
    },
    async findByProvider(provider, providerId) {
      const result = await query(
        'select record from interlock_users where provider = $1 and provider_id = $2', [provider, String(providerId)],
      );
      return rowJson(result.rows?.[0]?.record);
    },
    async getProviderToken(userId, provider) {
      const user = await users.get(userId);
      const token = user?.providerToken;
      if (!token || token.provider !== provider) return null;
      const accessToken = open(token.accessToken);
      return accessToken
        ? { accessToken, scope: token.scope ?? null, tokenType: token.tokenType ?? null, fetchedAt: token.fetchedAt ?? null }
        : null;
    },
    async upsertFromProfile(profile, { providerToken = null, now = clock() } = {}) {
      const id = userIdFor(profile.provider, profile.providerId);
      return transactional(async (client) => {
        const found = await client.query('select record from interlock_users where id = $1 for update', [id]);
        const existing = rowJson(found.rows?.[0]?.record);
        const iso = new Date(now).toISOString();
        const record = {
          id,
          provider: profile.provider,
          providerLabel: profile.providerLabel ?? profile.provider,
          providerId: String(profile.providerId),
          name: profile.name ?? 'Unknown user',
          username: profile.username ?? null,
          email: profile.email ?? null,
          emailVerified: profile.emailVerified === true,
          avatarUrl: profile.avatarUrl ?? null,
          createdAt: existing?.createdAt ?? iso,
          lastLoginAt: iso,
          loginCount: (existing?.loginCount ?? 0) + 1,
        };
        if (providerToken?.accessToken) {
          record.providerToken = {
            provider: profile.provider,
            accessToken: seal(providerToken.accessToken),
            scope: providerToken.scope ?? null,
            tokenType: providerToken.tokenType ?? null,
            fetchedAt: iso,
          };
        } else if (existing?.providerToken) {
          record.providerToken = existing.providerToken;
        }
        if (existing) {
          await client.query(
            `update interlock_users set provider = $2, provider_id = $3, record = $4::jsonb, updated_at = now()
             where id = $1`,
            [id, record.provider, record.providerId, JSON.stringify(record)],
          );
        } else {
          await client.query(
            `insert into interlock_users (id, provider, provider_id, record)
             values ($1, $2, $3, $4::jsonb)`,
            [id, record.provider, record.providerId, JSON.stringify(record)],
          );
        }
        return record;
      });
    },
    async count() {
      const result = await query('select count(*)::int as count from interlock_users');
      return Number(result.rows?.[0]?.count ?? 0);
    },
    async waitForPersistence() {},
  };

  const workspaces = {
    async get(id) {
      const result = await query('select record from interlock_workspaces where id = $1', [id]);
      return rowJson(result.rows?.[0]?.record);
    },
    isMember,
    async listForUser(userId) {
      // The number of workspaces per demo team is tiny. Filtering records here
      // keeps membership semantics identical to the local store and avoids a
      // JSON path query that differs across hosted Postgres variants.
      const result = await query('select record from interlock_workspaces');
      return (result.rows ?? []).map((row) => rowJson(row.record)).filter((record) => isMember(record, userId));
    },
    async findByCode(code) {
      const codeHash = hashInviteCode(String(code ?? ''));
      const result = await query('select record from interlock_workspaces where invite_code_hash = $1', [codeHash]);
      const record = rowJson(result.rows?.[0]?.record);
      return record && inviteCodesMatch(record.inviteCodeHash, code) ? record : null;
    },
    async create({ owner, name, repo }, { now = clock() } = {}) {
      return transactional(async (client) => {
        const id = workspaceId();
        const inviteCode = generateInviteCode();
        const iso = new Date(now).toISOString();
        const record = {
          id,
          name,
          repo: { ...repo },
          ownerUserId: owner.id,
          members: [publicMember(owner)],
          inviteCodeHash: hashInviteCode(inviteCode),
          createdAt: iso,
          updatedAt: iso,
        };
        await client.query(
          `insert into interlock_workspaces (id, owner_user_id, invite_code_hash, record)
           values ($1, $2, $3, $4::jsonb)`,
          [id, owner.id, record.inviteCodeHash, JSON.stringify(record)],
        );
        return { workspace: record, inviteCode };
      }, 12);
    },
    async join(code, user, { now = clock() } = {}) {
      const candidateHash = hashInviteCode(String(code ?? ''));
      return transactional(async (client) => {
        const found = await client.query(
          'select record from interlock_workspaces where invite_code_hash = $1 for update', [candidateHash],
        );
        const record = rowJson(found.rows?.[0]?.record);
        // Querying by a unique hash is fast; the timing-safe comparison is
        // still retained as defence in depth for a malformed legacy record.
        if (!record || !inviteCodesMatch(record.inviteCodeHash, code)) return { ok: false, error: 'invalid_code' };
        if (isMember(record, user.id)) return { ok: true, workspace: record };
        const next = cloneRecord(record);
        next.members.push(publicMember(user));
        next.updatedAt = new Date(now).toISOString();
        await client.query(
          `update interlock_workspaces set record = $2::jsonb, updated_at = now()
           where id = $1`,
          [next.id, JSON.stringify(next)],
        );
        return { ok: true, workspace: next };
      });
    },
    async regenerateCode(id, userId, { now = clock() } = {}) {
      return transactional(async (client) => {
        const found = await client.query('select record from interlock_workspaces where id = $1 for update', [id]);
        const record = rowJson(found.rows?.[0]?.record);
        if (!record) return { ok: false, error: 'not_found' };
        if (record.ownerUserId !== userId) return { ok: false, error: 'forbidden' };
        const inviteCode = generateInviteCode();
        const next = cloneRecord(record);
        next.inviteCodeHash = hashInviteCode(inviteCode);
        next.updatedAt = new Date(now).toISOString();
        await client.query(
          `update interlock_workspaces set invite_code_hash = $2, record = $3::jsonb, updated_at = now()
           where id = $1`,
          [id, next.inviteCodeHash, JSON.stringify(next)],
        );
        return { ok: true, inviteCode };
      }, 12);
    },
    async remove(id, userId) {
      return transactional(async (client) => {
        const found = await client.query('select record from interlock_workspaces where id = $1 for update', [id]);
        const record = rowJson(found.rows?.[0]?.record);
        if (!record) return { ok: false, error: 'not_found' };
        if (record.ownerUserId !== userId) return { ok: false, error: 'forbidden' };
        // Delete credentials in the same commit as the workspace. This makes a
        // delete immediately visible to every warm API process, not just on a
        // later cold start.
        await client.query('delete from interlock_agent_pairings where team_id = $1', [id]);
        await client.query('delete from interlock_mobile_pairings where team_id = $1', [id]);
        await client.query('delete from interlock_workspaces where id = $1', [id]);
        return { ok: true };
      });
    },
    async waitForPersistence() {},
  };

  const pairings = {
    async reveal(userId, teamId) {
      const result = await query(
        'select record from interlock_agent_pairings where user_id = $1 and team_id = $2', [userId, teamId],
      );
      return open(rowJson(result.rows?.[0]?.record)?.sealedToken);
    },
    async describe(userId, teamId) {
      const result = await query(
        'select record from interlock_agent_pairings where user_id = $1 and team_id = $2', [userId, teamId],
      );
      return describePairing(rowJson(result.rows?.[0]?.record));
    },
    async issue(userId, teamId, { now = clock() } = {}) {
      return transactional(async (client) => {
        const token = generatePairingToken();
        const iso = new Date(now).toISOString();
        const record = {
          user_id: userId,
          team_id: teamId,
          sealedToken: seal(token),
          createdAt: iso,
          rotatedAt: null,
          lastUsedAt: null,
        };
        const inserted = await client.query(
          `insert into interlock_agent_pairings (user_id, team_id, token_hash, record)
           values ($1, $2, $3, $4::jsonb)
           on conflict (user_id, team_id) do nothing returning record`,
          [userId, teamId, hashPairingToken(token), JSON.stringify(record)],
        );
        if (inserted.rows?.length) return { token, record };
        // Two requests hit “open Pair Agent” at the same time. Preserve the
        // first credential instead of silently rotating it underneath one tab.
        const existingResult = await client.query(
          'select record from interlock_agent_pairings where user_id = $1 and team_id = $2 for update', [userId, teamId],
        );
        const existing = rowJson(existingResult.rows?.[0]?.record);
        const existingToken = open(existing?.sealedToken);
        if (!existing || !existingToken) throw new Error('Existing pairing token cannot be decrypted');
        return { token: existingToken, record: existing };
      });
    },
    async rotate(userId, teamId, { now = clock() } = {}) {
      return transactional(async (client) => {
        const found = await client.query(
          'select record from interlock_agent_pairings where user_id = $1 and team_id = $2 for update', [userId, teamId],
        );
        const previousRecord = rowJson(found.rows?.[0]?.record);
        const token = generatePairingToken();
        const iso = new Date(now).toISOString();
        const record = {
          user_id: userId,
          team_id: teamId,
          sealedToken: seal(token),
          createdAt: previousRecord?.createdAt ?? iso,
          rotatedAt: iso,
          lastUsedAt: null,
        };
        await client.query(
          `insert into interlock_agent_pairings (user_id, team_id, token_hash, record)
           values ($1, $2, $3, $4::jsonb)
           on conflict (user_id, team_id) do update
           set token_hash = excluded.token_hash, record = excluded.record, updated_at = now()`,
          [userId, teamId, hashPairingToken(token), JSON.stringify(record)],
        );
        return { token, previous: describePairing(previousRecord), rotatedAt: iso };
      });
    },
    async resolve(token) {
      if (typeof token !== 'string' || !token.startsWith(PAIRING_TOKEN_PREFIX)) return null;
      const tokenHash = hashPairingToken(token);
      const result = await query('select record from interlock_agent_pairings where token_hash = $1', [tokenHash]);
      const record = rowJson(result.rows?.[0]?.record);
      if (!record || !pairingTokensMatch(tokenHash, token) || !open(record.sealedToken)) return null;
      return { user_id: record.user_id, team_id: record.team_id, record };
    },
    async count() {
      const result = await query('select count(*)::int as count from interlock_agent_pairings');
      return Number(result.rows?.[0]?.count ?? 0);
    },
    async waitForPersistence() {},
  };

  const mobilePairings = {
    async issue(userId, teamId) {
      if (!ID_PATTERN.test(userId) || !ID_PATTERN.test(teamId)) throw new Error('Invalid pairing identity');
      const token = `ilm_~${userId}~${teamId}~${crypto.randomBytes(32).toString('base64url')}`;
      const expiresAt = clock() + MOBILE_PAIRING_TTL_MS;
      await transactional((client) => client.query(
        `insert into interlock_mobile_pairings (user_id, team_id, token_hash, expires_at)
         values ($1, $2, $3, $4)
         on conflict (user_id, team_id) do update
         set token_hash = excluded.token_hash, expires_at = excluded.expires_at, updated_at = now()`,
        [userId, teamId, hashMobileToken(token), expiresAt],
      ));
      return { token, expiresAt };
    },
    async revoke(userId, teamId) {
      if (!ID_PATTERN.test(userId) || !ID_PATTERN.test(teamId)) throw new Error('Invalid pairing identity');
      await transactional((client) => client.query(
        `insert into interlock_mobile_pairings (user_id, team_id, token_hash, expires_at)
         values ($1, $2, null, 0)
         on conflict (user_id, team_id) do update
         set token_hash = null, expires_at = 0, updated_at = now()`,
        [userId, teamId],
      ));
    },
    async resolve(token) {
      const match = typeof token === 'string' && token.length <= 180 ? MOBILE_TOKEN_PATTERN.exec(token) : null;
      if (!match) return null;
      const [, userId, teamId] = match;
      const result = await query(
        'select token_hash, expires_at from interlock_mobile_pairings where user_id = $1 and team_id = $2', [userId, teamId],
      );
      const row = result.rows?.[0];
      const expiresAt = Number(row?.expires_at);
      const storedHash = row?.token_hash;
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= clock() || typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) return null;
      const actual = Buffer.from(hashMobileToken(token), 'hex');
      const expected = Buffer.from(storedHash, 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
      return { userId, teamId };
    },
  };

  try {
    await ensureSchema();
  } catch (error) {
    if (!suppliedPool) await pool.end();
    throw error;
  }
  return {
    kind: 'postgres-transactional',
    users,
    workspaces,
    pairings,
    mobilePairings,
    // Exposed for a readiness probe and for tests; callers do not need to
    // preload snapshots because every read above is fresh from Postgres.
    ready: ensureSchema,
    close: async () => pool.end?.(),
  };
}

export { publicWorkspace };
