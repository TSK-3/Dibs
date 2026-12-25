import { transactionalPostgresStoresFromEnv } from '../server/transactionalStore.js';

if (!process.argv.includes('--import-legacy') || !process.env.DATABASE_URL) {
  throw new Error('Set DATABASE_URL to the verified migration target and pass --import-legacy');
}
const store = await transactionalPostgresStoresFromEnv(process.env, { importLegacy: true });
await store.close();
