import React from 'react';
import { NavigationPath } from '../../types';
import { ArrowUpRight, LockKeyhole, TriangleAlert, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { formatTimestamp } from '../../lib/authClient';

interface AuthViewProps {
  onNavigate: (path: NavigationPath) => void;
}

const GitHubMark: React.FC = () => (
  <svg className="w-5 h-5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
    <path
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      fillRule="evenodd"
    />
  </svg>
);

const DemoMark: React.FC = () => <span className="material-symbols-outlined text-[18px]" aria-hidden="true">science</span>;

const ProviderMark: React.FC<{ id: string }> = ({ id }) => {
  if (id === 'google') return <ArrowUpRight size={18} aria-hidden />;
  if (id === 'github') return <GitHubMark />;
  return <DemoMark />;
};

const Banner: React.FC<{ tone: 'error' | 'notice'; children: React.ReactNode; onDismiss?: () => void }> = ({
  tone,
  children,
  onDismiss,
}) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={`flex items-start gap-2.5 px-3.5 py-3 rounded-md border text-xs leading-relaxed ${
      tone === 'error'
        ? 'bg-black border-white/40 text-white'
        : 'bg-black border-white/30 text-white'
    }`}
  >
    {tone === 'error' ? <TriangleAlert size={16} /> : <LockKeyhole size={16} />}
    <span className="flex-1">{children}</span>
    {onDismiss ? (
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss message"
        className="text-white hover:text-white transition-colors cursor-pointer"
      >
        <X size={16} />
      </button>
    ) : null}
  </div>
);

/** Signed-in state: everything the server actually knows about this session. */
const SessionPanel: React.FC<AuthViewProps> = ({ onNavigate }) => {
  const { user, session, providers, signIn, signOut, busyProvider } = useAuth();
  const current = session?.session ?? null;
  if (!user || !current) return null;

  const rows: { label: string; value: string; mono?: boolean }[] = [
    { label: 'Identity', value: user.id, mono: true },
    { label: 'Provider', value: user.providerLabel },
    { label: 'Account', value: user.username ? `@${user.username}` : user.email ?? '—', mono: true },
    { label: 'Email verified', value: user.emailVerified ? 'yes' : 'no' },
    { label: 'Session issued', value: formatTimestamp(current.issuedAt), mono: true },
    { label: 'Session expires', value: formatTimestamp(current.expiresAt), mono: true },
    { label: 'Sign-ins', value: String(user.loginCount) },
  ];

  return (
    <div className="w-full max-w-lg flex flex-col gap-4">
      <div className="bg-black border border-white/30 rounded-xl p-5 sm:p-8 flex flex-col gap-6">
        <div className="flex items-center gap-4">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt=""
              className="w-12 h-12 rounded-full border border-white/40 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-black border border-white/40 flex items-center justify-center text-white font-semibold">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="flex flex-col min-w-0">
            <span className="text-white font-semibold truncate">{user.name}</span>
            <span className="font-mono text-[11px] text-white truncate">
              {user.email ?? user.username ?? user.providerLabel}
            </span>
          </div>
          <span className="ml-auto px-2.5 py-1 rounded-full bg-black border border-white/30 font-mono text-[11px] text-white">
            {user.providerLabel.toUpperCase()}
          </span>
        </div>

        <div className="flex flex-col divide-y divide-white/20 border-y border-white/20">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 py-2.5">
              <span className="font-mono text-[11px] text-white uppercase">{row.label}</span>
              <span className={`text-xs text-white truncate ${row.mono ? 'font-mono' : ''}`}>{row.value}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('team-workspace')}
            className="flex-1 h-11 rounded-md bg-white text-black font-semibold text-sm transition-colors cursor-pointer"
          >
            Back to workspace
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="h-11 px-4 rounded-md bg-black border border-white/30 text-white text-sm font-medium hover:border-white transition-colors flex items-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">logout</span>
            Sign out
          </button>
        </div>
      </div>

      <div className="bg-black border border-white/20 rounded-xl p-5 flex flex-col gap-3">
        <span className="font-mono text-[11px] text-white uppercase">Switch account</span>
        <div className="flex flex-col sm:flex-row gap-2">
          {providers.filter((p) => p.configured).map((provider) => (
            <button
              key={provider.id}
              type="button"
              disabled={busyProvider !== null}
              onClick={() => signIn(provider.id)}
              className="flex-1 h-10 rounded-md bg-black border border-white/30 text-white text-xs font-medium hover:border-white transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:border-dashed disabled:cursor-not-allowed"
            >
              <ProviderMark id={provider.id} />
              {provider.label}
            </button>
          ))}
        </div>
        <p className="font-mono text-[11px] text-white leading-relaxed">
          SESSIONS ARE SIGNED WITH HMAC-SHA256, STORED IN AN HTTP-ONLY COOKIE, AND VALID FOR 12 HOURS
        </p>
      </div>
    </div>
  );
};

/**
 * The sign-in surface. Real OAuth providers (Gmail/Google and GitHub) are
 * driven by the identity service. It may additionally expose an explicitly
 * marked local demo identity, but only while the server's loopback-only dev
 * gate is enabled.
 */
export const AuthView: React.FC<AuthViewProps> = ({ onNavigate }) => {
  const { status, user, providers, error, notice, busyProvider, signIn, clearError } = useAuth();

  if (status === 'authenticated' && user) {
    return (
      <div className="min-h-[calc(100vh-4rem)] w-full flex items-center justify-center p-6">
        <SessionPanel onNavigate={onNavigate} />
      </div>
    );
  }

  const github = providers.find((provider) => provider.id === 'github');
  const demo = providers.find((provider) => provider.demo && provider.configured);
  const githubAction = github?.configured ? 'github' : demo?.id;
  const otherProviders = providers.filter((provider) => provider.configured && provider.id !== 'github' && !provider.demo);
  return (
    <div className="landing">
      <section className="intro">
        <h1>Agents <br /><span className="text-white/70">in sync.</span></h1>
        <p>Coordinate your coding agents in one workspace. See what’s claimed and get an alert when work overlaps.</p>
      </section>
      <section id="sign-in" className="signin-card" aria-labelledby="signin-title">
        <img className="size-11" src="/interlock-logo.svg" alt="" />
        <div>
          <h2 id="signin-title" className="text-2xl font-semibold tracking-tight">Sign in to Interlock</h2>
          <p className="mt-1 text-sm text-white/75">Access your team and workspaces.</p>
        </div>
        {error && <Banner tone="error" onDismiss={clearError}>{error}</Banner>}
        {notice && <Banner tone="notice">{notice}</Banner>}
        <button
          type="button"
          className="primary-action"
          disabled={!githubAction || busyProvider !== null}
          onClick={() => githubAction && signIn(githubAction)}
        >
          <GitHubMark /> {busyProvider && busyProvider === githubAction ? 'Signing in…' : 'Sign in with GitHub'}
        </button>
        {githubAction === 'demo' && <p className="text-xs text-white/75">GitHub sign-in opens the local preview until OAuth is configured.</p>}
        {!githubAction && <p className="text-xs text-white/75">{providers.length ? 'GitHub sign-in requires GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.' : 'The identity service is temporarily unavailable.'}</p>}
        {otherProviders.map((provider) => (
          <button key={provider.id} type="button" className="secondary-action" disabled={busyProvider !== null} onClick={() => signIn(provider.id)}>
            <ProviderMark id={provider.id} /> {busyProvider === provider.id ? 'Signing in…' : 'Sign in with ' + provider.label}
          </button>
        ))}
      </section>
    </div>
  );
};
