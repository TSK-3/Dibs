// src/lib/githubClient.ts — the SPA's only GitHub surface: repositories accessible
// to the signed-in account, served through the identity service's /api proxy.
import { apiGet } from './apiClient';

export interface RepoSummary {
  id: number;
  fullName: string;
  private: boolean;
  htmlUrl: string | null;
  description: string | null;
  defaultBranch: string | null;
  updatedAt: string | null;
  ownerLogin: string | null;
}

interface RepoPage {
  repos: RepoSummary[];
  nextPage: number | null;
  privateAccess: boolean;
  restricted: boolean;
}

export const fetchRepoPage = (page: number) => apiGet<RepoPage>('/github/repos?page=' + page);
