import { createApp } from './app.js';
import { loadConfig, resolveSessionSecret } from './config.js';
import { createLogger } from './logger.js';
import { transactionalPostgresStoresFromEnv } from './transactionalStore.js';

export async function bootstrap(options = {}) {
  const config = options.config ?? loadConfig();
  const env = options.env ?? process.env;
  const logger = options.logger ?? createLogger({ level: config.logLevel, json: config.logJson });
  if (config.production && [config.publicUrl, config.clientUrl].some((value) => new URL(value).protocol !== 'https:')) {
    throw new Error('Production requires HTTPS for AUTH_PUBLIC_URL and APP_URL');
  }
  const sessionSecret = options.sessionSecret ?? resolveSessionSecret({
    secret: env.SESSION_SECRET, logger, production: config.production, filePath: config.sessionSecretFile,
  });
  const stores = await transactionalPostgresStoresFromEnv(env, { logger, encryptionKey: sessionSecret });
  if (!stores && config.production) throw new Error('Transactional PostgreSQL storage is required in production');
  if (!stores && (env.UPSTASH_REDIS_REST_URL || env.UPSTASH_REDIS_REST_TOKEN)) {
    throw new Error('Legacy snapshot storage requires an explicit migration to PostgreSQL; refusing empty fallback');
  }
  const app = createApp({ ...options, config, env, logger, sessionSecret, ...stores });
  app.locals.closeStorage = () => stores?.close();
  app.locals.storageKind = stores?.kind ?? 'local-files';
  return app;
}
