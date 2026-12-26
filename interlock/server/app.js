// server/app.js — the identity HTTP surface for Interlock.
//
// Endpoints
//   GET  /api/health                       liveness + provider state
//   GET  /api/auth/providers               which buttons the UI should render
//   GET  /api/auth/:provider/start         → 302 to Google / GitHub (PKCE + state)
//   GET  /api/auth/:provider/callback      code → token → profile → session → 302
//   GET  /api/auth/me                      current session, 401 when signed out
//   POST /api/auth/logout                  clear the session cookie
//
// The browser never sees a provider access token: the code exchange happens
// here, server-side, and the client only ever receives an HttpOnly session
// cookie plus the public profile of the account that signed in.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { loadConfig, resolveSessionSecret } from './config.js';
import { createLogger } from './logger.js';
import { DIST_DIR, DEFAULT_DATA_DIR } from './paths.js';
import { UserStore } from './users.js';
import { createSessionCodec, serializeCookie, clearCookie, parseCookies } from './session.js';
import { PROVIDERS, ProviderError, describeProviders, getProvider, maskToken } from './providers.js';
import { listRepoPage } from './github.js';
import { WorkspaceStore, publicWorkspace, validateWorkspaceInput } from './workspaces.js';
import { PairingStore } from './pairing.js';
import { createMeshAuth } from './meshAuth.js';
import { createMobilePairingStore, resolveMobileWsUrl } from './mobilePairing.js';
import { createBackendRelay, createMcpRouter, createPairingGuard, extractBearerToken } from './mcp.js';
import {
  buildAuthorizeUrl,
  buildRedirectUri,
  createPkcePair,
  createStateValue,
  exchangeCodeForToken,
  fetchProfile,
} from './oauth.js';

/**
 * Only same-origin, path-absolute return targets are allowed, so a crafted
 * `?returnTo=https://evil.example` can never turn our callback into an open
 * redirect. Anything unexpected degrades to the app root.
 */
export function safeReturnTo(value, fallback = '/') {
  if (typeof value !== 'string' || value.length > 512) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (!/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#[\]]*$/.test(value)) return fallback;
  return value;
}

/** Fixed-window per-IP limiter — the auth endpoints are the only ones exposed. */
export function createFixedWindowLimiter({ max, windowMs, clock = Date.now } = {}) {
  const hits = new Map();
  return {
    check(key, now = clock()) {
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + windowMs });
        return { allowed: true, remaining: Math.max(0, max - 1) };
      }
      entry.count += 1;
      if (entry.count > max) return { allowed: false, remaining: 0, retryAfterMs: entry.resetAt - now };
      return { allowed: true, remaining: Math.max(0, max - entry.count) };
    },
    sweep(now = clock()) {
      for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
    },
    size: () => hits.size,
  };
}

/** The session payload is public data — still, keep the wire shape explicit. */
const publicUser = (user) => ({
  id: user.id,
  provider: user.provider,
  providerLabel: user.providerLabel,
  name: user.name,
  username: user.username,
  email: user.email,
  emailVerified: user.emailVerified,
  avatarUrl: user.avatarUrl,
  createdAt: user.createdAt,
  lastLoginAt: user.lastLoginAt,
  loginCount: user.loginCount,
});

// A local demo identity is intentionally NOT another OAuth provider. It is a
// small, explicit test harness for a developer running all three Interlock
// processes on their own machine. Keep every condition here: a typo in a
// deployment environment must never turn into an authentication bypass.
const LOCAL_DEMO_USER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const localHostnames = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isLoopbackHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && localHostnames.has(url.hostname);
  } catch {
    return false;
  }
}

function isLoopbackRequest(req) {
  const address = String(req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
  return address === '127.0.0.1' || address === '::1';
}

function localDemoEnabled({ env, config }) {
  const requested = /^(1|true)$/i.test(String(env.AUTH_DEMO_MODE ?? ''));
  const demoUser = String(env.AUTH_DEMO_USER ?? 'local-user').trim();
  return requested && !config.production && env.NODE_ENV !== 'production' && LOCAL_DEMO_USER.test(demoUser) &&
    isLoopbackHttpUrl(config.publicUrl) && isLoopbackHttpUrl(config.clientUrl);
}

function localDemoProfile(env) {
  // localDemoEnabled() validates this before this function is called. It is
  // configuration, not a browser-controlled identity, so a local caller
  // cannot choose to impersonate an arbitrary account through a query string.
  const subject = String(env.AUTH_DEMO_USER ?? 'local-user').trim();
  return {
    provider: 'local-demo',
    providerLabel: 'Local demo',
    providerId: subject,
    name: `Local demo (${subject})`,
    username: subject,
    email: `${subject}@local.invalid`,
    emailVerified: true,
    avatarUrl: null,
  };
}

function localDemoDescriptor({ env, config }) {
  if (!localDemoEnabled({ env, config })) return null;
  return {
    id: 'demo',
    label: 'Local demo',
    accountLabel: 'Local test identity',
    scopes: [],
    pkce: false,
    configured: true,
    setupEnv: [],
    demo: true,
  };
}

export function createApp(options = {}) {
  const config = { ...loadConfig(), ...(options.config ?? {}) };
  const logger = options.logger ?? createLogger({ level: config.logLevel, json: config.logJson });
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const providers = options.providers ?? PROVIDERS;
  const meshAuth = createMeshAuth(config.meshTicketSecret);
  const demoProvider = () => localDemoDescriptor({ env, config });

  // The session key must be resolved before the stores: the user directory
  // derives an encryption key from it to seal provider tokens at rest.
  const sessionSecret = options.sessionSecret ?? resolveSessionSecret({
    logger,
    production: config.production,
    filePath: config.sessionSecretFile,
  });

  const users = options.users ?? new UserStore({
    filePath: config.usersFile,
    logger,
    encryptionKey: sessionSecret,
  });
  const workspaces = options.workspaces ?? new WorkspaceStore({
    filePath: config.workspacesFile ?? path.join(config.dataDir ?? DEFAULT_DATA_DIR, 'workspaces.json'),
    logger,
  });
  const pairings = options.pairings ?? new PairingStore({
    filePath: config.pairingFile ?? path.join(config.dataDir ?? DEFAULT_DATA_DIR, 'pairing.json'),
    logger,
    encryptionKey: sessionSecret,
  });
  const mobilePairings = options.mobilePairings ?? createMobilePairingStore({
    directory: path.join(config.dataDir ?? DEFAULT_DATA_DIR, 'mobile-pairings'),
    durable: options.durable,
  });
  const mobileWsUrl = resolveMobileWsUrl(config.mobileWsUrl || config.wsBackendUrl, config);
  const mobileMembership = async (teamId, userId) => {
    if (!options.durable) {
      const workspace = await workspaces.get(teamId);
      return workspace && workspaces.isMember(workspace, userId) ? workspace : null;
    }
    // Serverless web handlers can cache a directory. Never use that stale copy
    // to mint a new mobile lease: re-check current durable membership.
    const snapshot = await options.durable.load('workspaces');
    const fresh = new WorkspaceStore({ initialSnapshot: snapshot, logger: {} });
    const workspace = fresh.get(teamId);
    return workspace && fresh.isMember(workspace, userId) ? workspace : null;
  };
  const sessionCodec = options.sessionCodec ??
    createSessionCodec({ secret: sessionSecret, ttlMs: config.sessionTtlMs });
  // A separate signing context for the OAuth round-trip, so a state token can
  // never be replayed as a session token.
  const stateCodec = createSessionCodec({
    secret: `${sessionSecret}:oauth-state`,
    ttlMs: config.stateTtlMs,
    issuer: 'interlock-oauth-state',
  });

  const limiter = createFixedWindowLimiter({ max: config.rateMax, windowMs: config.rateWindowMs });
  setInterval(() => limiter.sweep(), Math.max(30_000, config.rateWindowMs)).unref?.();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(express.json({ limit: '16kb' }));

  // Baseline browser hardening for a cookie-authenticated surface.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  const cookieOptions = () => ({ path: '/', secure: config.cookieSecure });

  const rateLimited = (req, res, next) => {
    const key = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    const verdict = limiter.check(key);
    if (!verdict.allowed) {
      logger.warn(`[auth] rate limit hit for ${key}`);
      res.setHeader('Retry-After', String(Math.ceil((verdict.retryAfterMs ?? 1000) / 1000)));
      return res.status(429).json({ ok: false, error: 'rate_limited' });
    }
    return next();
  };

  const issueSession = (res, user, { returnTo = '/' } = {}) => {
    const { token } = sessionCodec.issue({
      sub: user.id,
      sid: crypto.randomUUID(),
      provider: user.provider,
    });
    res.append('Set-Cookie', serializeCookie(config.sessionCookie, token, {
      ...cookieOptions(),
      maxAgeMs: config.sessionTtlMs,
    }));
    logger.info(`[auth] session issued: ${user.id} via ${user.provider}`);
    // Hand the browser back to the SPA — this ends the OAuth round-trip.
    return redirectToClient(res, {
      status: 'success',
      provider: user.provider,
      returnTo,
    });
  };

  const redirectToClient = (res, { status, error, provider, returnTo = '/' } = {}) => {
    const url = new URL(`${config.clientUrl}${safeReturnTo(returnTo)}`);
    if (status) url.searchParams.set('auth', status);
    if (error) url.searchParams.set('auth_error', error);
    if (provider) url.searchParams.set('auth_provider', provider);
    return res.redirect(302, url.toString());
  };

  const readSession = (req) => {
    const token = parseCookies(req.headers.cookie)[config.sessionCookie];
    const session = token ? sessionCodec.read(token) : null;
    return session?.provider === 'local-demo' && !demoProvider() ? null : session;
  };

  /**
   * Shared guard for the authenticated API surface (workspaces, GitHub proxy).
   * Attaches the fresh user record as req.authUser or answers 401 JSON.
   */
  const requireSession = async (req, res, next) => {
    const session = readSession(req);
    if (!session) return res.status(401).json({ ok: false, error: 'no_session' });
    const user = await users.get(session.sub);
    if (!user) {
      // The directory no longer knows this subject (fresh .data) — drop the cookie.
      res.append('Set-Cookie', clearCookie(config.sessionCookie, cookieOptions()));
      return res.status(401).json({ ok: false, error: 'unknown_identity' });
    }
    req.authUser = user;
    return next();
  };

  /** Validate and burn the one-time state cookie that guards the callback. */
  const consumePendingState = (req, res, providerId) => {
    const pending = stateCodec.read(parseCookies(req.headers.cookie)[config.stateCookie]);
    res.append('Set-Cookie', clearCookie(config.stateCookie, cookieOptions())); // single use
    const queryState = typeof req.query.state === 'string' ? req.query.state : null;
    if (!pending || pending.provider !== providerId || !queryState || pending.state !== queryState) {
      return { error: 'state_mismatch' };
    }
    return { pending };
  };

  const api = express.Router();
  const mcpGuard = createPairingGuard({ pairings, users, workspaces, logger });
  // Express 4 does not forward rejected async handlers to error middleware.
  for (const method of ['get', 'post', 'delete']) {
    const register = api[method].bind(api);
    api[method] = (route, ...handlers) => register(route, ...handlers.map((handler) =>
      (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next)));
  }

  // ── discovery + session ──────────────────────────────────────────────────
  api.get('/health', async (req, res) => {
    const providerInfo = describeProviders({ env, providers });
    const demo = demoProvider();
    if (demo) providerInfo.push(demo);
    res.json({
      ok: true,
      env: config.env,
      uptime_s: Math.round(process.uptime()),
      identities: await users.count(),
      providers: providerInfo.map(({ id, configured }) => ({ id, configured })),
    });
  });

  api.get('/auth/providers', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const providerInfo = describeProviders({ env, providers });
    const demo = demoProvider();
    if (demo) providerInfo.push(demo);
    res.json({
      ok: true,
      providers: providerInfo,
    });
  });

  api.get('/auth/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = readSession(req);
    if (!session) return res.status(401).json({ ok: false, error: 'no_session' });
    const user = await users.get(session.sub);
    if (!user) {
      // The directory no longer knows this subject (fresh .data) — drop the cookie.
      res.append('Set-Cookie', clearCookie(config.sessionCookie, cookieOptions()));
      return res.status(401).json({ ok: false, error: 'unknown_identity' });
    }
    return res.json({
      ok: true,
      user: publicUser(user),
      session: { id: session.sid, provider: session.provider, issuedAt: session.iat, expiresAt: session.exp },
    });
  });

  api.post('/auth/logout', (req, res) => {
    if (readSession(req)) logger.info('[auth] session cleared on request');
    res.append('Set-Cookie', clearCookie(config.sessionCookie, cookieOptions()));
    return res.json({ ok: true });
  });

  // ── OAuth round-trips ────────────────────────────────────────────────────

  const unknownProvider = (res, id) =>
    res.status(404).json({ ok: false, error: 'unknown_provider', provider: id });

  // An opt-in local test identity. It is deliberately a separate, exact route
  // rather than a branch in the OAuth flow: Google/GitHub still require their
  // real client credentials, state, and callback exchange. The gate includes
  // the environment, loopback-only origin *and request* checks, and an
  // explicit flag.
  api.get('/auth/demo/start', rateLimited, async (req, res) => {
    if (!demoProvider() || !isLoopbackRequest(req)) return unknownProvider(res, 'demo');
    const returnTo = safeReturnTo(req.query.returnTo, '/');
    try {
      const user = await users.upsertFromProfile(localDemoProfile(env));
      await users.waitForPersistence?.();
      logger.info('[auth] local demo session issued');
      return issueSession(res, user, { returnTo });
    } catch (err) {
      logger.error(`[auth] local demo sign-in failed: ${err?.message ?? err}`);
      return redirectToClient(res, { error: 'server_error', provider: 'demo', returnTo });
    }
  });

  /** Step 1: bounce the browser to the provider with a fresh state + PKCE pair. */
  api.get('/auth/:provider/start', rateLimited, (req, res) => {
    const entry = getProvider(req.params.provider, { env, providers });
    if (!entry) return unknownProvider(res, req.params.provider);
    const { provider, credentials } = entry;

    const returnTo = safeReturnTo(req.query.returnTo, '/');
    const { verifier, challenge } = createPkcePair();
    const state = createStateValue();

    // verifier + returnTo must survive the provider round-trip without being
    // readable from the URL, so they travel in a short-lived signed cookie.
    const { token: stateToken } = stateCodec.issue({ provider: provider.id, state, verifier, returnTo });
    res.append('Set-Cookie', serializeCookie(config.stateCookie, stateToken, {
      ...cookieOptions(),
      maxAgeMs: config.stateTtlMs,
    }));

    if (!credentials.configured) {
      // Fail closed: no credentials means this provider cannot complete a
      // sign-in, and the operator is told exactly which variables are missing.
      logger.error(
        `[auth] ${provider.id} is not configured — set ${provider.clientIdEnv} and ${provider.clientSecretEnv}`,
      );
      return redirectToClient(res, { error: `${provider.id}_not_configured`, provider: provider.id, returnTo });
    }

    // The broad repo scope is optional. Never take arbitrary scopes from a URL.
    const includePrivate = provider.id === 'github' && req.query.access === 'private';
    const authorizeUrl = buildAuthorizeUrl({
      provider: includePrivate ? { ...provider, scopes: [...provider.scopes, 'repo'] } : provider,
      credentials,
      redirectUri: buildRedirectUri(provider.id, config.publicUrl),
      state,
      codeChallenge: challenge,
    });
    logger.info(`[auth] → ${provider.id} authorize (returnTo=${returnTo})`);
    return res.redirect(302, authorizeUrl);
  });

  /** Any callback failure ends up back in the SPA with a stable error code. */
  const handleCallbackFailure = (res, err, provider, returnTo) => {
    if (err instanceof ProviderError) {
      logger.error(`[auth] ${provider.id} ${err.code}: ${err.message}`);
      return redirectToClient(res, {
        error: err.code === 'network' ? 'provider_unreachable' : 'provider_error',
        provider: provider.id,
        returnTo,
      });
    }
    logger.error(`[auth] unexpected failure in ${provider.id} callback: ${err?.stack ?? err}`);
    return redirectToClient(res, { error: 'server_error', provider: provider.id, returnTo });
  };

  /** Step 2: verify state, exchange the code, upsert the identity, mint a session. */
  api.get('/auth/:provider/callback', rateLimited, async (req, res) => {
    const entry = getProvider(req.params.provider, { env, providers });
    if (!entry) return unknownProvider(res, req.params.provider);
    const { provider, credentials } = entry;

    const { pending, error } = consumePendingState(req, res, provider.id);
    if (!pending) {
      logger.warn(`[auth] rejected ${provider.id} callback: ${error}`);
      return redirectToClient(res, { error, provider: provider.id });
    }

    // The user pressed "cancel"/"deny" at the provider.
    if (typeof req.query.error === 'string') {
      logger.warn(`[auth] ${provider.id} denied: ${req.query.error} ${req.query.error_description ?? ''}`.trim());
      return redirectToClient(res, { error: 'provider_denied', provider: provider.id, returnTo: pending.returnTo });
    }

    if (!credentials.configured) {
      return redirectToClient(res, {
        error: `${provider.id}_not_configured`,
        provider: provider.id,
        returnTo: pending.returnTo,
      });
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      return redirectToClient(res, { error: 'missing_code', provider: provider.id, returnTo: pending.returnTo });
    }

    try {
      const token = await exchangeCodeForToken({
        provider,
        credentials,
        code,
        redirectUri: buildRedirectUri(provider.id, config.publicUrl),
        codeVerifier: pending.verifier,
        fetchImpl,
        logger,
      });
      const profile = await fetchProfile({ provider, accessToken: token.accessToken, fetchImpl });
      if (!profile.emailVerified) {
        logger.warn(`[auth] ${provider.id} account ${profile.providerId} has an unverified email address`);
      }
      // Keep the freshly exchanged access token (encrypted at rest) so the
      // service can call provider APIs later — e.g. list GitHub repositories.
      const user = await users.upsertFromProfile(profile, {
        providerToken: { accessToken: token.accessToken, scope: token.scope, tokenType: token.tokenType },
      });
      // Vercel may freeze a function as soon as the response is sent. Do not
      // acknowledge a login until the identity/token snapshot is durable.
      await users.waitForPersistence?.();
      return issueSession(res, user, { returnTo: pending.returnTo });
    } catch (err) {
      return handleCallbackFailure(res, err, provider, pending.returnTo);
    }
  });

  // ── GitHub integration: repositories accessible to this GitHub session ──────
  api.get('/github/repos', requireSession, async (req, res) => {
    if (req.authUser.provider !== 'github') {
      return res.status(403).json({ ok: false, error: 'not_github_session' });
    }
    const stored = await users.getProviderToken(req.authUser.id, 'github');
    if (!stored) {
      // Sessions issued before token persistence (or a revoked grant) must
      // re-authenticate once so the service can hold a fresh token again.
      return res.status(409).json({ ok: false, error: 'github_token_missing' });
    }
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      const page = req.query.page ?? '1';
      if (typeof page !== 'string' || !/^[1-9][0-9]{0,6}$/.test(page)) {
        return res.status(400).json({ ok: false, error: 'invalid_page' });
      }
      const result = await listRepoPage({ accessToken: stored.accessToken, fetchImpl, page: Number(page) });
      const privateAccess = (stored.scope ?? '').split(/[,\s]+/).includes('repo');
      return res.json({ ok: true, ...result, privateAccess });
    } catch (err) {
      if (err instanceof ProviderError) {
        logger.warn(`[github] repos failed: ${err.code}: ${err.message}`);
        const status =
          err.code === 'github_rate_limited' ? 429 :
          err.code === 'github_token_missing' || err.code === 'github_token_rejected' ? 409 : 502;
        return res.status(status).json({ ok: false, error: err.code });
      }
      logger.error(`[github] repos unexpected failure: ${err?.stack ?? err}`);
      return res.status(502).json({ ok: false, error: 'github_unreachable' });
    }
  });

  // ── Workspaces: create / list / join / inspect / rotate code / delete ────
  api.post('/workspaces', requireSession, rateLimited, async (req, res) => {
    const validation = validateWorkspaceInput(req.body ?? {});
    if (!validation.ok) {
      return res.status(400).json({ ok: false, error: 'validation_error', detail: validation.detail });
    }
    const { workspace, inviteCode } = await workspaces.create({
      owner: req.authUser,
      name: validation.name,
      repo: validation.repo,
    });
    await workspaces.waitForPersistence?.();
    logger.info(
      `[workspaces] ${workspace.id} "${workspace.name}" created by ${req.authUser.id} (repo=${workspace.repo.fullName})`,
    );
    // The invite code is visible exactly once here — only its hash is stored.
    return res.status(201).json({ ok: true, workspace: publicWorkspace(workspace), inviteCode });
  });

  api.get('/workspaces', requireSession, async (req, res) => {
    return res.json({ ok: true, workspaces: (await workspaces.listForUser(req.authUser.id)).map(publicWorkspace) });
  });

  api.post('/workspaces/join', requireSession, rateLimited, async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '') : '';
    if (code.length !== 6) {
      return res.status(400).json({ ok: false, error: 'validation_error', detail: 'code must be exactly 6 digits' });
    }
    const result = await workspaces.join(code, req.authUser);
    if (!result.ok) {
      logger.warn(`[workspaces] join failed for ${req.authUser.id}: ${result.error}`);
      return res.status(result.error === 'invalid_code' ? 404 : 400).json({ ok: false, error: result.error });
    }
    await workspaces.waitForPersistence?.();
    logger.info(`[workspaces] ${result.workspace.id} joined by ${req.authUser.id}`);
    return res.json({ ok: true, workspace: publicWorkspace(result.workspace) });
  });

  api.get('/workspaces/:id', requireSession, async (req, res) => {
    const record = await workspaces.get(req.params.id);
    if (!record || !workspaces.isMember(record, req.authUser.id)) {
      return res.status(404).json({ ok: false, error: 'not_found' });
    }
    return res.json({ ok: true, workspace: publicWorkspace(record) });
  });

  api.get('/workspaces/:id/live-ticket', requireSession, rateLimited, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const workspace = await workspaces.get(req.params.id);
    if (!workspace || !workspaces.isMember(workspace, req.authUser.id)) {
      return res.status(404).json({ ok: false, error: 'not_found' });
    }
    if (!meshAuth && config.production) {
      return res.status(503).json({ ok: false, error: 'live_mesh_not_configured' });
    }
    const userId = req.authUser.id;
    const ticket = meshAuth?.issue({ userId, teamId: workspace.id }) ?? null;
    return res.json({ ok: true, userId, ticket });
  });

  api.post('/agent/live-ticket', rateLimited, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    mcpGuard(req, res, (error) => {
      if (error) {
        logger.error('[agent] failed to resolve terminal pairing');
        return res.status(503).json({ ok: false, error: 'agent_unavailable' });
      }
      if (!meshAuth && config.production) {
        return res.status(503).json({ ok: false, error: 'live_mesh_not_configured' });
      }
      const identity = req.agentIdentity;
      return res.json({ ...identity, ticket: meshAuth?.issue(identity) ?? null });
    });
  });

  api.post('/workspaces/:id/invite/regenerate', requireSession, rateLimited, async (req, res) => {
    const result = await workspaces.regenerateCode(req.params.id, req.authUser.id);
    if (!result.ok) {
      const status = result.error === 'not_found' ? 404 : result.error === 'forbidden' ? 403 : 400;
      return res.status(status).json({ ok: false, error: result.error });
    }
    await workspaces.waitForPersistence?.();
    logger.info(`[workspaces] ${req.params.id} invite code rotated by ${req.authUser.id}`);
    return res.json({ ok: true, inviteCode: result.inviteCode });
  });

  api.delete('/workspaces/:id', requireSession, async (req, res) => {
    const result = await workspaces.remove(req.params.id, req.authUser.id);
    if (!result.ok) {
      const status = result.error === 'not_found' ? 404 : result.error === 'forbidden' ? 403 : 400;
      return res.status(status).json({ ok: false, error: result.error });
    }
    await workspaces.waitForPersistence?.();
    logger.info(`[workspaces] ${req.params.id} deleted by ${req.authUser.id}`);
    return res.json({ ok: true });
  });

  // ── Agent pairing: the token that lets a coding agent act as this user ───
  // GET issues the token on first visit, then re-displays it. The plaintext is
  // only ever served over an authenticated session — the MCP side receives it
  // as a Bearer credential pasted into the agent's config.
  const pairingPayload = (workspace, token, meta) => ({
    ok: true,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    token,
    mcpUrl: config.mcpPublicUrl,
    // The exact block the user pastes into their agent's MCP config — the token
    // is the auth, so no login ever happens inside the agent.
    config: {
      mcpServers: {
        interlock: {
          url: config.mcpPublicUrl,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    meta,
  });

  api.get('/workspaces/:id/pairing', requireSession, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const workspace = await workspaces.get(req.params.id);
    if (!workspace || !workspaces.isMember(workspace, req.authUser.id)) {
      return res.status(404).json({ ok: false, error: 'not_found' });
    }
    let token = await pairings.reveal(req.authUser.id, workspace.id);
    if (!token) {
      ({ token } = await pairings.issue(req.authUser.id, workspace.id));
      await pairings.waitForPersistence?.();
      logger.info(`[pairing] token issued for ${req.authUser.id}@${workspace.id}`);
    }
    return res.json(pairingPayload(workspace, token, await pairings.describe(req.authUser.id, workspace.id)));
  });

  api.post('/workspaces/:id/pairing/regenerate', requireSession, rateLimited, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const workspace = await workspaces.get(req.params.id);
    if (!workspace || !workspaces.isMember(workspace, req.authUser.id)) {
      return res.status(404).json({ ok: false, error: 'not_found' });
    }
    const { token, rotatedAt } = await pairings.rotate(req.authUser.id, workspace.id);
    await pairings.waitForPersistence?.();
    // The old token is deleted in the same mutation — anything already pasted
    // with it stops resolving on the very next MCP call.
    logger.info(`[pairing] token regenerated for ${req.authUser.id}@${workspace.id} (previous token invalidated)`);
    return res.json(pairingPayload(workspace, token, { createdAt: rotatedAt, rotatedAt, lastUsedAt: null }));
  });

  const phoneRoute = (fn) => (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    Promise.resolve(fn(req, res)).catch(() => {
      logger.error('[phone] pairing operation failed');
      if (!res.headersSent) res.status(503).json({ ok: false, error: 'mobile_unavailable' });
    });
  };

  api.post('/workspaces/:id/mobile-pairing', requireSession, rateLimited, phoneRoute(async (req, res) => {
    if (!meshAuth || !mobileWsUrl) return res.status(503).json({ ok: false, error: 'mobile_not_configured' });
    const workspace = await mobileMembership(req.params.id, req.authUser.id);
    if (!workspace) return res.status(404).json({ ok: false, error: 'not_found' });
    const data = await mobilePairings.issue(req.authUser.id, workspace.id);
    return res.status(201).json({ ok: true, ...data });
  }));

  api.delete('/workspaces/:id/mobile-pairing', requireSession, rateLimited, phoneRoute(async (req, res) => {
    const workspace = await mobileMembership(req.params.id, req.authUser.id);
    if (!workspace) {
      return res.status(404).json({ ok: false, error: 'not_found' });
    }
    await mobilePairings.revoke(req.authUser.id, workspace.id);
    return res.json({ ok: true });
  }));

  api.post('/mobile/live-ticket', rateLimited, phoneRoute(async (req, res) => {
    if (!meshAuth || !mobileWsUrl) return res.status(503).json({ ok: false, error: 'mobile_not_configured' });
    const identity = await mobilePairings.resolve(extractBearerToken(req.headers.authorization));
    if (!identity) return res.status(401).json({ ok: false, error: 'invalid_mobile_pairing' });
    const user = await users.get(identity.userId);
    if (!user || (user.provider === 'local-demo' && !demoProvider())) {
      return res.status(401).json({ ok: false, error: 'invalid_mobile_pairing' });
    }
    const workspace = await mobileMembership(identity.teamId, identity.userId);
    if (!workspace) return res.status(401).json({ ok: false, error: 'invalid_mobile_pairing' });
    return res.json({
      ok: true, ...identity, workspaceName: workspace.name, wsUrl: mobileWsUrl,
      ticket: meshAuth.issue(identity),
    });
  }));

  // Every /api miss is JSON — never the SPA shell.
  api.use((req, res) => res.status(404).json({ ok: false, error: 'not_found', path: req.path }));
  app.use('/api', api);

  // ── MCP endpoint for paired coding agents (Bearer pairing token) ─────────
  // Mounted at app level (not /api) because agents POST here directly, with the
  // token resolving to a {user_id, team_id} pair from the same stores above.
  const mcpRelay = options.mcpRelay ??
    createBackendRelay({
      backendUrl: config.wsBackendUrl, timeoutMs: config.mcpTimeoutMs, logger, meshAuth,
      requireMeshAuth: config.production,
    });
  app.use('/mcp', createMcpRouter({ guard: mcpGuard, relay: mcpRelay, logger }));

  // ── single-process deploy shape: serve the built SPA from here too ────────
  if (config.serveStatic && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res) =>
      res.sendFile(path.join(DIST_DIR, 'index.html'), { headers: { 'Cache-Control': 'no-store' } }));
    logger.debug?.(`[auth] serving built frontend from ${DIST_DIR}`);
  }

  // eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity
  app.use((err, req, res, next) => {
    logger.error(`[auth] unhandled error on ${req.method} ${req.originalUrl}: ${err?.stack ?? err}`);
    if (res.headersSent) return;
    res.status(500).json({ ok: false, error: 'server_error' });
  });

  app.locals.config = config;
  app.locals.users = users;
  app.locals.sessionCodec = sessionCodec;
  app.locals.workspaces = workspaces;
  app.locals.pairings = pairings;
  app.locals.logger = logger;
  return app;
}
