import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, GitFork, LockKeyhole, RotateCw, Search } from 'lucide-react';
import { ApiError, describeApiError } from '../../lib/apiClient';
import { RepoSummary, fetchRepoPage } from '../../lib/githubClient';

interface RepoSelectProps {
  value: RepoSummary | null;
  onChange: (repo: RepoSummary) => void;
}

export function RepoSelect({ value, onChange }: RepoSelectProps) {
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [refresh, setRefresh] = useState(0);
  const [restricted, setRestricted] = useState(false);
  const [privateAccess, setPrivateAccess] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setRepos([]);
      setLoading(true);
      setError(null);
      setRestricted(false);
      setPrivateAccess(false);
      const all = new Map<number, RepoSummary>();
      let page: number | null = 1;
      try {
        while (page !== null && !cancelled) {
          const result = await fetchRepoPage(page);
          if (cancelled) return;
          for (const repo of result.repos) all.set(repo.id, repo);
          setRepos(Array.from(all.values()));
          setPrivateAccess(result.privateAccess);
          if (result.restricted) setRestricted(true);
          page = result.nextPage;
        }
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? repos.filter(r => r.fullName.toLowerCase().includes(q) ||
      r.description?.toLowerCase().includes(q)) : repos;
  }, [repos, query]);

  useEffect(() => {
    if (open) document.getElementById(listId + '-' + highlight)?.scrollIntoView({block: 'nearest'});
  }, [highlight, open, listId]);

  function close() {
    setOpen(false);
    setQuery('');
    setHighlight(0);
  }

  function choose(repo: RepoSummary) {
    close();
    onChange(repo);
  }

  const reconnect = error instanceof ApiError && ['github_token_rejected', 'github_token_missing'].includes(error.code);
  return (
    <div className="flex flex-col gap-2 min-w-0"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={listId + '-search'} className="text-sm font-medium">GitHub repository</label>
        <button type="button" aria-label="Refresh repositories" title="Refresh repositories"
          className="flex items-center gap-2 text-xs" onClick={() => { close(); setRefresh(r => r + 1); }}>
          <span aria-live="polite">{loading ? 'Loading…' : repos.length + ' available'}</span>
          <RotateCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      <div className="relative">
        <div className="flex items-center gap-3 rounded-xl border border-white/30 px-4 focus-within:border-white">
          {open ? <Search size={17} /> : <GitFork size={17} />}
          <input id={listId + '-search'} ref={input} role="combobox" aria-expanded={open}
            aria-controls={open ? listId : undefined} aria-autocomplete="list" autoComplete="off"
            aria-activedescendant={open && filtered[highlight] ? listId + '-' + highlight : undefined}
            className="h-12 flex-1 bg-transparent text-base outline-none truncate"
            value={open ? query : value?.fullName ?? ''}
            placeholder={open ? 'Search by name or description' : 'Choose a repository'}
            onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            onChange={e => { setOpen(true); setQuery(e.target.value); setHighlight(0); }}
            onKeyDown={e => {
              if (e.key === 'Escape') { close(); return; }
              if (e.key === 'Tab') { close(); return; }
              if (!['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
              e.preventDefault();
              if (!open) { setOpen(true); return; }
              if (e.key === 'Enter') {
                if (filtered[highlight]) choose(filtered[highlight]);
              } else {
                setHighlight(h => Math.max(0, Math.min(filtered.length - 1, h + (e.key === 'ArrowUp' ? -1 : 1))));
              }
            }} />
          <button type="button" tabIndex={-1} aria-label="Toggle repositories" className="py-3"
            onMouseDown={e => e.preventDefault()} onClick={() => {
              if (open) close();
              else { input.current?.focus(); setOpen(true); }
            }}><ChevronDown size={17} className={open ? 'rotate-180' : ''} /></button>
        </div>
        {open && (
          <div className="repo-menu absolute inset-x-0 top-full mt-2 z-30 rounded-2xl border border-white/30 bg-black p-1.5">
            <div id={listId} role="listbox" aria-label="GitHub repositories" className="overflow-y-auto max-h-[min(19rem,40svh)]">
              {filtered.map((repo, index) => (
                <div key={repo.id} role="option" id={listId + '-' + index} aria-selected={value?.id === repo.id}
                  onMouseDown={e => e.preventDefault()} onClick={() => choose(repo)}
                  onMouseMove={() => setHighlight(index)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 ${index === highlight ? 'bg-white text-black' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{repo.fullName}</div>
                    {repo.description && <div className="text-xs truncate mt-1">{repo.description}</div>}
                  </div>
                  {repo.private && <LockKeyhole size={15} aria-label="Private repository" />}
                  {value?.id === repo.id && <Check size={16} />}
                </div>
              ))}
            </div>
            {filtered.length === 0 && <p className="text-sm p-3" role="status">
              {loading ? 'Searching GitHub…' : error ? 'Listing incomplete. Retry below.' : query ? 'No matching repositories.' : 'No accessible repositories.'}
            </p>}
          </div>
        )}
      </div>
      {error != null && <div role="alert" className="text-sm">
        {describeApiError(error)}{' '}
        {reconnect ? <a className="secondary-action" href="/api/auth/github/start">Reconnect GitHub</a>
          : <button type="button" className="secondary-action" onClick={() => { close(); setRefresh(r => r + 1); }}>Retry</button>}
      </div>}
      {restricted && <p className="text-sm">Your organization requires GitHub SSO approval for some repositories.</p>}
      {!loading && !privateAccess && !error && (
        <details className="text-sm py-1">
          <summary className="cursor-pointer">Missing private repositories?</summary>
          <p className="my-3 leading-relaxed">GitHub’s repo permission includes read and write access. Interlock only lists repository details. Your organization may require separate approval.</p>
          <a className="secondary-action" href="/api/auth/github/start?access=private">Review access on GitHub</a>
        </details>
      )}
    </div>
  );
}
