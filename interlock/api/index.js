import path from 'node:path';
import dotenv from 'dotenv';
import { APP_ROOT } from '../server/paths.js';

dotenv.config({ path: [path.join(APP_ROOT, '.env.local'), path.join(APP_ROOT, '.env')], quiet: true });
const { bootstrap } = await import('../server/bootstrap.js');
let appPromise;

export default async function handler(req, res) {
  try {
    appPromise ??= bootstrap().catch((error) => { appPromise = undefined; throw error; });
    const app = await appPromise;
    return app(req, res);
  } catch {
    console.error('[auth] identity initialization unavailable');
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'identity_unavailable' }));
    }
  }
}
