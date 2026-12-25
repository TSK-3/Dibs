// src/components/views/TeamWorkspaceView.tsx — Step 1: create a workspace bound
// to one of your REAL GitHub repositories, or join one with a 6-digit invite
// code verified server-side. Everything here talks to the identity service.
import React, { useState } from 'react';
import { NavigationPath } from '../../types';
import { RepoSummary } from '../../lib/githubClient';
import { useAuth } from '../../auth/AuthContext';
import { useWorkspace } from '../../state/WorkspaceContext';
import { ArrowRight, FolderPlus, UsersRound, KeyRound } from 'lucide-react';
import { RepoSelect } from './RepoSelect';

interface TeamWorkspaceViewProps {
  onNavigate: (path: NavigationPath) => void;
}

const formatWhen = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

export const TeamWorkspaceView: React.FC<TeamWorkspaceViewProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const { activeWorkspace, workspaces, create, join, select, regenerateInvite, remove, busy } = useWorkspace();
  const [name, setName] = useState('');
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [manualRepo, setManualRepo] = useState('');
  const repoName = user?.provider === 'github' ? repo?.fullName : manualRepo.trim();
  const [createError, setCreateError] = useState<string | null>(null);
  const [revealedCode, setRevealedCode] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState(false);

  const [joinCode, setJoinCode] = useState<string[]>(['', '', '', '', '', '']);
  const [joinError, setJoinError] = useState<string | null>(null);
  const joinCodeValue = joinCode.join('');

  const handleCreate = async () => {
    setCreateError(null);
    if (!name.trim()) return setCreateError('Give the workspace a name first.');
    if (!repoName) return setCreateError('Enter or pick a repository to bind.');
    try {
      const { workspace, inviteCode } = await create({
        name: name.trim(),
        repo: {
          fullName: repoName,
          private: repo?.private ?? false,
          defaultBranch: repo?.defaultBranch ?? null,
          htmlUrl: repo?.htmlUrl ?? null,
        },
      });
      setRevealedCode(inviteCode);
      void workspace;
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create the workspace.');
    }
  };

  const handleJoinDigit = (index: number, value: string) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const next = [...joinCode];
    next[index] = digit;
    setJoinCode(next);
    setJoinError(null);
    if (digit && index < 5) {
      const inputs = document.querySelectorAll<HTMLInputElement>('input[data-join-digit]');
      inputs[index + 1]?.focus();
    }
  };

  const handleJoin = async () => {
    setJoinError(null);
    if (joinCodeValue.length !== 6) return setJoinError('Enter the full 6-digit invite code.');
    try {
      await join(joinCodeValue);
      setJoinCode(['', '', '', '', '', '']);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not join that workspace.');
    }
  };

  const handleRegenerate = async () => {
    if (!activeWorkspace) return;
    try {
      setRevealedCode(await regenerateInvite(activeWorkspace.id));
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not rotate the invite code.');
    }
  };

  const handleDelete = async () => {
    if (!activeWorkspace) return;
    if (!window.confirm(`Delete workspace "${activeWorkspace.name}"? Members lose access immediately.`)) return;
    try {
      await remove(activeWorkspace.id);
      setRevealedCode(null);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not delete the workspace.');
    }
  };

  const copyCode = async () => {
    if (!revealedCode) return;
    try {
      await navigator.clipboard.writeText(revealedCode);
    } catch {
      setCreateError('Select the invite code to copy it manually.');
      return;
    }
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 2000);
  };

  // ── Active workspace: real overview card ─────────────────────────────────
  if (activeWorkspace) {
    const isOwner = user?.id === activeWorkspace.ownerUserId;
    return (
      <div className="page">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="page-heading">
            <span className="eyebrow">Workspace</span>
            <h1 className="page-title">{activeWorkspace.name}</h1>
            <p className="font-mono text-sm break-all">{activeWorkspace.repo.fullName}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button className="secondary-action" onClick={() => onNavigate('pair-agent')}><KeyRound size={16} /> Pair a device</button>
            <button className="primary-action" onClick={() => onNavigate('agent-fleet-dashboard')}>Open dashboard <ArrowRight size={16} /></button>
          </div>
        </div>
        {createError && <p role="alert">{createError}</p>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
          {/* Workspace card */}
          <div className="panel justify-between">
            <div className="flex flex-col gap-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className="font-mono text-xs text-white uppercase tracking-wider">Access</span>
                  <h2 className="text-xl text-white font-semibold">Team members</h2>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-black border border-white/30 font-mono text-[11px] text-white">
                  {activeWorkspace.repo.private ? 'PRIVATE REPO' : 'PUBLIC REPO'}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                <span className="font-mono text-[11px] text-white uppercase">Repository</span>
                <div className="p-3 bg-black border border-white/20 rounded-md flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm text-white font-mono truncate">{activeWorkspace.repo.fullName}</span>
                    {activeWorkspace.repo.defaultBranch ? (
                      <span className="text-[11px] text-white font-mono">
                        default: {activeWorkspace.repo.defaultBranch}
                      </span>
                    ) : null}
                  </div>
                  {activeWorkspace.repo.htmlUrl ? (
                    <a
                      href={activeWorkspace.repo.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-black hover:bg-white/10 text-white text-xs font-mono border border-white/40 transition-colors cursor-pointer"
                    >
                      Open ↗
                    </a>
                  ) : null}
                </div>
              </div>

              {/* Real members */}
              <div className="flex flex-col gap-2">
                <span className="font-mono text-[11px] text-white uppercase">
                  Members ({activeWorkspace.members.length})
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeWorkspace.members.map((member) => (
                    <div
                      key={member.userId}
                      className="p-2.5 bg-black rounded-lg border border-white/20 flex items-center gap-2.5"
                    >
                      {member.avatarUrl ? (
                        <img
                          src={member.avatarUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 rounded-full object-cover border border-white/40"
                        />
                      ) : (
                        <span className="w-7 h-7 rounded-full bg-black border border-white/40 flex items-center justify-center text-[11px] font-semibold text-white">
                          {member.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-medium text-white truncate">
                          {member.name}
                          {member.userId === activeWorkspace.ownerUserId ? ' · owner' : ''}
                          {member.userId === user?.id ? ' · you' : ''}
                        </span>
                        <span className="text-[11px] text-white font-mono truncate">
                          {member.username ?? member.provider}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {workspaces.length > 1 ? (
                <div className="flex flex-col gap-2">
                  <span className="font-mono text-[11px] text-white uppercase">
                    Your other workspaces ({workspaces.length - 1})
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {workspaces
                      .filter((w) => w.id !== activeWorkspace.id)
                      .map((w) => (
                        <button
                          key={w.id}
                          onClick={() => { setRevealedCode(null); setCreateError(null); select(w.id); }}
                          className="px-3 py-1.5 rounded-lg bg-black border border-white/30 text-white hover:text-white hover:border-white text-xs font-mono transition-colors cursor-pointer"
                        >
                          {w.name}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="pt-8 flex flex-col gap-2">
              {isOwner ? (
                <button
                  onClick={handleDelete}
                  disabled={busy}
                  className="w-full py-2.5 rounded-md border border-white/50 text-white hover:bg-white/10 text-xs font-mono transition-colors cursor-pointer disabled:border-dashed disabled:cursor-not-allowed"
                >
                  Delete workspace
                </button>
              ) : null}
              <button
                onClick={() => onNavigate('connect-agents')}
                className="w-full flex items-center justify-center gap-2 py-4 bg-white hover:underline text-black font-semibold text-sm rounded-md transition-all cursor-pointer"
              >
                <span>Connect Agents</span>
                <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
              </button>
            </div>
          </div>

          {/* Invite code card */}
          <div className="panel justify-between">
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-1.5">
                <span className="font-mono text-xs text-white uppercase tracking-wider">Invite Code</span>
                <h2 className="text-xl text-white font-semibold">Bring teammates in</h2>
                <p className="text-xs sm:text-sm text-white mt-1 leading-relaxed">
                  Share the six-digit code privately. Generating a new code invalidates the previous one.
                </p>
              </div>

              {revealedCode ? (
                <div className="flex flex-wrap gap-3 items-center justify-between bg-black border border-white/30 px-4 py-4 rounded-md">
                  <div className="text-2xl font-mono font-medium text-white tracking-widest select-all">
                    {revealedCode.slice(0, 3)} • {revealedCode.slice(3)}
                  </div>
                  <button
                    onClick={copyCode}
                    className="flex items-center gap-2 px-3.5 py-2 bg-black hover:bg-white/10 text-white rounded-lg text-xs font-mono transition-colors cursor-pointer border border-white/40"
                  >
                    <span className="material-symbols-outlined text-[16px]">content_copy</span>
                    <span>{copyFeedback ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
              ) : (
                <div className="p-4 bg-black border border-white/20 rounded-md font-mono text-xs text-white leading-relaxed">
                  Your current code is hidden.
                </div>
              )}

              <button
                onClick={handleRegenerate}
                disabled={busy}
                className="flex items-center justify-center gap-2 w-full py-3 bg-black hover:bg-white/10 text-white rounded-md text-sm font-mono transition-colors cursor-pointer border border-white/40 disabled:border-dashed disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[18px]">cached</span>
                <span>{revealedCode ? 'Rotate & show new code' : 'Generate new code'}</span>
              </button>

              <div className="p-3 bg-black border border-white/20 rounded-md font-mono text-[11px] text-white leading-relaxed">
                CREATED {formatWhen(activeWorkspace.createdAt)} · LAST CHANGE {formatWhen(activeWorkspace.updatedAt)}
              </div>
            </div>

            <div className="pt-8">
              <button
                onClick={() => { setRevealedCode(null); setCreateError(null); select(null); }}
                className="w-full py-2.5 rounded-md border border-white/40 text-white hover:text-white hover:border-white text-xs font-mono transition-colors cursor-pointer"
              >
                Create or join another workspace
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── No workspace yet: create or join ─────────────────────────────────────
  return (
    <div className="page">
      <div className="page-heading">
        <span className="eyebrow">Workspace setup</span>
        <h1 className="page-title">Where will you work?</h1>
        <p>Connect a repository or join your team with an invite code.</p>
      </div>
      {workspaces.length > 0 && (
        <div className="flex flex-wrap gap-3 items-center">
          <span className="eyebrow mr-3">Your workspaces</span>
          {workspaces.map(w => (
            <button key={w.id} className="secondary-action break-all" onClick={() => select(w.id)}>
              {w.name}<ArrowRight size={16} />
            </button>
          ))}
        </div>
      )}
      {createError ? (
        <div role="alert" className="px-4 py-3 rounded-md border border-white/40 bg-black text-white text-xs leading-relaxed">
          {createError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
        {/* CARD 1: CREATE WORKSPACE */}
        <div className="panel justify-between">
          <div className="flex flex-col gap-6">
            <div>
              <FolderPlus className="mb-5" size={26} strokeWidth={1.5} />
              <h2 className="text-xl text-white font-semibold mt-1">Create a workspace</h2>
              <p className="text-xs sm:text-sm text-white mt-1.5 leading-relaxed">
                Choose a name and repository to get an invite code.
              </p>
            </div>

            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <label htmlFor="workspace-name" className="eyebrow">Workspace name</label>
                <div className="flex items-center bg-black border border-white/30 rounded-md px-4 py-3 focus-within:border-white transition-colors">
                  <span className="material-symbols-outlined text-white text-[20px] mr-3">domain</span>
                  <input
                    type="text"
                    id="workspace-name" value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={64}
                    placeholder="e.g. Core Platform"
                    className="w-full bg-transparent text-sm text-white outline-none font-mono"
                  />
                </div>
              </div>

              {/* REAL repository dropdown — your GitHub repos via /api/github/repos */}
              {user?.provider === 'github' ? <RepoSelect value={repo} onChange={setRepo} /> : (
                <label className="flex flex-col gap-2">
                  <span className="eyebrow">Repository</span>
                  <input aria-label="Repository (owner/repo)" placeholder="owner/repo" value={manualRepo}
                  onChange={(event) => setManualRepo(event.target.value)}
                  className="w-full rounded-md bg-black border border-white/30 px-4 py-3 text-sm font-mono text-white" />
                </label>
              )}
            </div>
          </div>

          <div className="pt-8">
            <button
              onClick={handleCreate}
              disabled={busy || !name.trim() || !repoName}
              className="w-full flex items-center justify-center gap-2 py-4 bg-white hover:underline text-black font-semibold text-sm rounded-md transition-all cursor-pointer disabled:border-dashed disabled:cursor-not-allowed"
            >
              <span>{busy ? 'Creating…' : 'Create workspace'}</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>
        </div>

        {/* CARD 2: JOIN WORKSPACE — server-verified 6-digit code */}
        <div className="panel justify-between">
          <div className="flex flex-col gap-6">
            <div>
              <UsersRound className="mb-5" size={26} strokeWidth={1.5} />
              <h2 className="text-xl text-white font-semibold mt-1">Join a workspace</h2>
              <p className="text-xs sm:text-sm text-white mt-1.5 leading-relaxed">
                Enter the six digits your teammate shared with you.
              </p>
            </div>

            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <label className="text-xs font-mono text-white uppercase">6-Digit Invite Code</label>
                <div className="grid grid-cols-6 gap-2 py-2">
                  {joinCode.map((digit, index) => (
                    <input
                      key={index}
                      aria-label={`Invite digit ${index + 1}`}
                      onPaste={event => {
                        const digits = event.clipboardData.getData('text').replace(/\D/g, '');
                        if (digits.length !== 6) return;
                        event.preventDefault();
                        setJoinError(null);
                        setJoinCode(digits.split(''));
                        document.querySelectorAll<HTMLInputElement>('input[data-join-digit]')[5]?.focus();
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleJoinDigit(index, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !joinCode[index] && index > 0) {
                          const prev = document.querySelectorAll<HTMLInputElement>('input[data-join-digit]');
                          prev[index - 1]?.focus();
                        }
                        if (e.key === 'Enter') void handleJoin();
                      }}
                      data-join-digit
                      className="h-14 text-center text-xl font-mono font-semibold bg-black border border-white/40 text-white rounded-md outline-none focus:border-white focus:bg-white/10 transition-all"
                    />
                  ))}
                </div>
              </div>

              {joinError ? (
                <div role="alert" className="px-3.5 py-3 rounded-md border border-white/40 bg-black text-white text-xs leading-relaxed">
                  {joinError}
                </div>
              ) : null}
            </div>
          </div>

          <div className="pt-8">
            <button
              onClick={handleJoin}
              disabled={busy || joinCodeValue.length !== 6}
              className="w-full flex items-center justify-center gap-2 py-4 bg-black hover:bg-white/10 text-white font-medium text-sm rounded-md transition-all cursor-pointer border border-white/40 disabled:border-dashed disabled:cursor-not-allowed"
            >
              <span>{busy ? 'Verifying…' : 'Join workspace'}</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeamWorkspaceView;
