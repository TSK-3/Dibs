// Only the identity service sees the GitHub access token.
import { ProviderError } from './providers.js';

const GITHUB_API_BASE = 'https://api.github.com';

function githubHeaders(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'interlock-identity',
  };
}

/** GitHub repo JSON → the shape the web console consumes. */
export function normalizeRepo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'number' ? raw.id : null;
  const fullName = typeof raw.full_name === 'string' && raw.full_name ? raw.full_name : null;
  if (id === null || !fullName) return null;
  return {
    id,
    fullName,
    private: raw.private === true,
    htmlUrl: typeof raw.html_url === 'string' ? raw.html_url : null,
    description: typeof raw.description === 'string' ? raw.description : null,
    defaultBranch: typeof raw.default_branch === 'string' ? raw.default_branch : null,
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    ownerLogin: raw?.owner?.login ? String(raw.owner.login) : null,
  };
}

// One bounded request per page. Never send the bearer token to a URL from
// the browser or the Link header. GitHub's default affiliations include
// owned, organization and collaborator repositories.
export async function listRepoPage({ accessToken, fetchImpl = fetch, page = 1 } = {}) {
  if (!accessToken) throw new ProviderError('github_token_missing', 'No stored GitHub token');
  const url = new URL('/user/repos', GITHUB_API_BASE);
  url.search = new URLSearchParams({
    visibility: 'all', sort: 'updated', direction: 'desc', per_page: '100', page: String(page),
  }).toString();
  let response;
  try {
    response = await fetchImpl(url.href, {
      headers: githubHeaders(accessToken), redirect: 'error', signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ProviderError('github_unreachable', 'GitHub repository request failed');
  }
  const header = name => response.headers?.get?.(name);
  if (response.status === 429 || (response.status === 403 && (header('x-ratelimit-remaining') === '0' || header('retry-after')))) {
    throw new ProviderError('github_rate_limited', 'GitHub API rate limit reached');
  }
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError('github_token_rejected', 'GitHub denied access');
  }
  if (!response.ok) throw new ProviderError('github_unreachable', 'GitHub repository request failed');
  let body;
  try { body = JSON.parse(await response.text()); } catch { body = null; }
  if (!Array.isArray(body)) throw new ProviderError('github_unreachable', 'Invalid repository list');
  return {
    repos: body.map(normalizeRepo).filter(Boolean),
    nextPage: /rel="next"/i.test(header('link') ?? '') ? page + 1 : null,
    restricted: Boolean(header('x-github-sso')),
  };
}
