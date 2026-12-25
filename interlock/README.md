# Interlock — web console + identity service

The Interlock web console (React + Vite + Tailwind) together with the identity
service that signs people in with **Gmail (Google)** or **GitHub** over real
OAuth 2.0.

Two processes, one command:

| Process | Port | What it is |
|---|---|---|
| Web console | `3000` | Vite dev server for the SPA in `src/` |
| Identity service | `8787` | Express app in `server/`: OAuth, sessions, user directory |

The SPA only ever talks to `http://localhost:3000/api/...`; Vite proxies `/api`
to the identity service. Cookies are scoped to the host (not the port), so the
session cookie the callback sets on `localhost:8787` is sent to `localhost:3000`
— no CORS, no third-party-cookie workarounds.

## Quick start

```bash
npm ci
npm run dev:full      # identity service + web console together
```

Open **http://localhost:3000**.

Google and GitHub use real OAuth credentials. Until a provider's `client_id` /
`client_secret` are present, its button is disabled in the UI and
`/api/auth/<provider>/start` fails closed with `<provider>_not_configured`. The
identity service logs exactly which variables are missing at boot.

For an offline local UI/test run, you may explicitly set
`AUTH_DEMO_MODE=1` in `.env.local`. This exposes one clearly labelled **Local
demo** identity only when both `AUTH_PUBLIC_URL` and `APP_URL` are loopback
`http://` URLs, the request itself comes from loopback, and `NODE_ENV` is not
`production`. It never talks to, replaces, or weakens Google/GitHub OAuth;
production rejects it even if the variable is accidentally present.
`AUTH_DEMO_USER=local-user` optionally chooses the fixed local test identity
(it is server configuration, never a browser-supplied identity). Use real OAuth
for every shared or deployed environment.

For a local smoke run, start `npm run dev:full` with demo mode enabled, then
run `node scripts/smoke-workspace.mjs` from another terminal in `interlock/`.
Use a disposable development data directory via `AUTH_DATA_DIR`. In the
console, sign in, create a workspace with a test repository name such as
`local/demo`, and open Fleet Dashboard. Follow the native pairing and
collision checks in the [deployment runbook](DEPLOY.md#9-pair-the-native-app-with-a-web-workspace).
To run the smoke without a separate development server, use
`node scripts/smoke-workspace.mjs --isolated`.

## Deploying to Vercel

The console deploys as one Vercel project: the SPA on the edge plus the
identity service as a serverless function, same-origin `/api/*` just like
development. Team creation and joining needs durable storage on Vercel
(PostgreSQL) — the step-by-step guide with every environment
variable, the OAuth redirect URIs for a custom domain, and a verification
checklist is in [`DEPLOY.md`](DEPLOY.md).

## Wire up real Gmail and GitHub sign-in

1. Copy the template: `cp .env.example .env.local`
2. **Google (Gmail)**: [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
   → *Create credentials* → *OAuth client ID* → *Web application*.
   Authorized redirect URI:
   `http://localhost:8787/api/auth/google/callback`
3. **GitHub**: [Developer settings](https://github.com/settings/developers) →
   *OAuth Apps* → *New OAuth App*.
   Authorization callback URL:
   `http://localhost:8787/api/auth/github/callback`
4. Put the four values in `.env.local`:

```ini
GOOGLE_CLIENT_ID="…"
GOOGLE_CLIENT_SECRET="…"
GITHUB_CLIENT_ID="…"
GITHUB_CLIENT_SECRET="…"
```

5. Restart the service. The boot log prints the exact redirect URI each provider
   expects — if a sign-in fails with `redirect_uri_mismatch`, compare it there.

## How the sign-in works

1. The SPA calls `GET /api/auth/:provider/start?returnTo=…`. The service mints a
   random `state` and a PKCE verifier/challenge, then stores them in a
   short-lived signed `HttpOnly` cookie before redirecting to the provider.
2. The provider authenticates the user and redirects back to
   `GET /api/auth/:provider/callback?code=…&state=…`.
3. The callback verifies and burns the state cookie (single use), exchanges the
   code for an access token **server-side**, and fetches the profile from the
   provider — the browser never sees a provider token.
4. The profile is normalized and upserted into the identity directory with a
   deterministic id (`sha256(provider:providerId)`), so repeat sign-ins reuse the
   same record and only bump `lastLoginAt` / `loginCount`.
5. A signed (`HMAC-SHA256`, `v1.payload.signature`) session token is set as an
   `HttpOnly; SameSite=Lax` cookie and the browser is sent back to the SPA with
   `?auth=success` (or `?auth_error=<code>`).
6. On load the SPA calls `GET /api/auth/me` to hydrate the session;
   `POST /api/auth/logout` clears it.

Failures never leak: the SPA receives a stable error code (`state_mismatch`,
`provider_denied`, `provider_error`, `provider_unreachable`, `missing_code`,
`*_not_configured`, `server_error`) which it maps to human copy.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Liveness, provider configuration, identity count |
| `GET` | `/api/auth/providers` | Which buttons the UI may render (`configured`, `setupEnv`) |
| `GET` | `/api/auth/:provider/start` | Begin the OAuth round-trip (302) |
| `GET` | `/api/auth/:provider/callback` | Exchange code, upsert identity, mint session (302) |
| `GET` | `/api/auth/me` | Current session + profile (401 when signed out) |
| `POST` | `/api/auth/logout` | Clear the session cookie |
| `GET` | `/api/github/repos` | One page of repositories available to this GitHub session |
| `POST` | `/api/workspaces` | Create a workspace (returns the invite code **once**) |
| `GET` | `/api/workspaces` | Workspaces the session owns or belongs to |
| `GET` | `/api/workspaces/:id` | One workspace (members only) |
| `POST` | `/api/workspaces/join` | Join by 6-digit invite code (server-verified) |
| `POST` | `/api/workspaces/:id/invite/regenerate` | Rotate the invite code (owner) |
| `DELETE` | `/api/workspaces/:id` | Delete the workspace (owner) |

## Workspaces & GitHub repositories

The server encrypts the GitHub access token at rest using the session secret.
The browser requests `GET /api/github/repos?page=1` and continues until
`nextPage` is null. The picker combines owned, organization and collaborator
repositories, deduplicates by ID and searches names and descriptions.

Default sign-in uses `read:user user:email`. To include private repositories,
open **Missing private repositories?** and choose **Review access on GitHub**.
This optional OAuth grant requests `repo`, which includes write access.
Interlock only calls GitHub's read endpoints. Organization approval and SSO
can limit what the user sees.

For a staging deployment, register the exact branch origin followed by
`/api/auth/github/callback` in a separate GitHub OAuth app. Set both
`AUTH_PUBLIC_URL` and `APP_URL` to that origin in the branch's Preview scope.
Add `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, a random `SESSION_SECRET`
of at least 32 characters, and a staging-only PostgreSQL `DATABASE_URL`.
Redeploy Preview after changes. Verify `/api/health` reports GitHub configured
before testing sign-in, search, selection and workspace creation.

Workspaces bind a name to one repository plus members. The 6-digit invite code
is generated server-side and shown exactly once; only its sha256 hash is stored,
and joins are verified with a timing-safe comparison. Workspace state lives in PostgreSQL on hosted deployments and
`.data/workspaces.json` for local file-backed development.

The sign-in gate also means the token only exists for sessions created **after**
token persistence shipped — an older session must sign in once more before
`/api/github/repos` works (the UI says so explicitly via `github_token_missing`).

## Live agent mesh (root backend)

`npm run dev:full` starts THREE processes: the identity service (:8787), the
Vite app (:3000), and the repo-root WebSocket backend (:8090, with
`SCOPES_OPEN=1` so file-path scopes like `auth/login.tsx` work alongside the
enum; the port stays off Windows' commonly reserved :8080). The console
connects to the mesh through the Vite `/ws` proxy the moment a workspace is
active. The full stack uses signed tickets, including locally. In the browser,
use the Fleet Dashboard to publish or release a claim, and **Pair Agent → Connect
your phone** to issue a key. For a separate unsigned mesh demo, run at the repo root:

```bash
npm run demo
```

`scripts/agent.mjs` posts a real intent, holds the claim, prints interrupts,
and releases the claim on Ctrl+C. Everything the Fleet Dashboard shows —
roster, claims, collisions, interrupts — is live backend traffic, no mocks.

## Configuration

All optional; [`.env.example`](.env.example) lists everything.

| Variable | Default | Meaning |
|---|---|---|
| `AUTH_PUBLIC_URL` | `http://localhost:8787` | Base URL used to build provider redirect URIs |
| `APP_URL` | `http://localhost:3000` | Where the browser returns after sign-in |
| `SESSION_SECRET` | generated in dev | Session signing key (≥ 32 chars, **required in production**) |
| `SESSION_TTL_MS` | `43200000` | Session lifetime (12 h) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | Gmail sign-in (**required** to enable it) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | — | GitHub sign-in (**required** to enable it) |
| `AUTH_DEMO_MODE` | off | Opt-in loopback development/test identity; ignored in production |
| `AUTH_DEMO_USER` | `local-user` | Fixed local demo identity; only read when demo mode passes every safety gate |
| `COOKIE_SECURE` | off (on in production) | `Secure` session cookie |
| `TRUST_PROXY` | unset | Set behind a load balancer so rate limiting sees real IPs |
| `AUTH_RATE_MAX` / `AUTH_RATE_WINDOW_MS` | `120` / `300000` | Per-IP budget on the auth endpoints |
| `AUTH_SERVE_STATIC` | on | Serve `dist/` from the identity service too |

State lives in `.data/` (git-ignored): `users.json` (identity directory) and
`session-secret` (generated development key).

## Scripts

| Command | Description |
|---|---|
| `npm run dev:full` | Identity service **and** web console, one terminal |
| `npm run dev` | Web console only (`:3000`) |
| `npm run auth` | Identity service only, watch mode (`:8787`) |
| `npm run build` | Production build of the SPA into `dist/` |
| `npm start` | Identity service; also serves `dist/` when it exists |
| `npm test` | `node --test` suite for the identity service |
| `npm run lint` | `tsc --noEmit` |

## Tests

`npm test` covers the whole contract with the provider APIs stubbed: signed
session round-trips and tamper/expiry rejection, cookie serialization, open
redirect rejection, the rate limiter, the identity directory, profile
normalization for both providers, the complete Google and GitHub round-trips
(including PKCE and the verified-email fallback), forged/replayed state,
provider failures, "cancel" at the provider, and the fail-closed path for a
provider that has no credentials.

## Security notes

- Only `HttpOnly`, `SameSite=Lax` cookies carry sessions; nothing is kept in
  `localStorage`.
- `state` and the PKCE verifier live in a signed, single-use cookie — a callback
  without it is rejected before the provider is ever contacted.
- Google and GitHub use PKCE (`S256`). Client secrets stay on the server.
- `returnTo` accepts same-origin paths only, so the callback cannot be turned
  into an open redirect.
- Production refuses to boot without a strong `SESSION_SECRET` and rate-limits
  the auth endpoints per IP.


