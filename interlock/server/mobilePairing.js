import crypto from 'node:crypto';
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';

const ID = '[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}';
const ID_PATTERN = new RegExp(`^${ID}$`);
const TOKEN_PATTERN = new RegExp(`^ilm_~(${ID})~(${ID})~[a-zA-Z0-9_-]{43}$`);
const hash = (token) => crypto.createHash('sha256').update(token).digest();
const TTL_MS = 30 * 24 * 60 * 60_000;

export function createMobilePairingStore({ directory, durable, clock = Date.now }) {
  const key = (userId, teamId) => {
    if (!ID_PATTERN.test(userId) || !ID_PATTERN.test(teamId)) throw new Error('Invalid pairing identity');
    return `mobile-pair-${userId}~${teamId}`;
  };
  const save = async (id, record) => {
    if (durable) {
      if (!(await durable.save(id, record))) throw new Error('Phone pairing storage write failed');
      return;
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const destination = path.join(directory, `${id}.json`);
    const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
      await rename(temporary, destination);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  };
  const load = async (id) => {
    if (durable) return durable.load(id);
    try {
      return JSON.parse(await readFile(path.join(directory, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  return {
    async issue(userId, teamId) {
      const id = key(userId, teamId);
      const token = `ilm_~${userId}~${teamId}~${crypto.randomBytes(32).toString('base64url')}`;
      const expiresAt = clock() + TTL_MS;
      await save(id, { hash: hash(token).toString('hex'), expiresAt });
      return { token, expiresAt };
    },
    async revoke(userId, teamId) {
      await save(key(userId, teamId), { hash: null, expiresAt: 0 });
    },
    async resolve(token) {
      const match = typeof token === 'string' && token.length <= 180 ? TOKEN_PATTERN.exec(token) : null;
      if (!match) return null;
      const [, userId, teamId] = match;
      const record = await load(key(userId, teamId));
      if (!record || !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= clock()) return null;
      if (typeof record.hash !== 'string' || !/^[a-f0-9]{64}$/.test(record.hash)) return null;
      if (!crypto.timingSafeEqual(Buffer.from(record.hash, 'hex'), hash(token))) return null;
      return { userId, teamId };
    },
  };
}

export function resolveMobileWsUrl(value, { production = false } = {}) {
  try {
    const url = new URL(value);
    const isLoopback = ['localhost', '127.0.0.1', '10.0.2.2', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'wss:' && (production || url.protocol !== 'ws:' || !isLoopback)) return null;
    if (url.username || url.password || url.hash || url.search) return null;
    return url.toString();
  } catch {
    return null;
  }
}
