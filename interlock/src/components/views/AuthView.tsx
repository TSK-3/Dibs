import React from 'react';
import { NavigationPath } from '../../types';
import { ArrowUpRight, LockKeyhole, Smartphone, Monitor, TriangleAlert, X } from 'lucide-react';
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
            className="flex-1 h-11 rounded-md bg-white text-black font-semibold text-sm hover:underline transition-colors cursor-pointer"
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

  const ready = providers.filter(p => p.configured && (p.id !== 'demo' || p.demo));
  return (
    <div className="mx-auto max-w-6xl min-h-[calc(100svh-4rem)] grid items-center gap-14 px-5 py-12 sm:px-10 lg:grid-cols-2 lg:gap-20">
      <section className="@container flex flex-col items-start min-w-0">
        <h1 className="font-display text-[clamp(2rem,13cqw,4.6rem)] tracking-[-0.06em] leading-[1.03]">
          One workspace.<br />No overlap.
        </h1>
        <p className="mt-6 max-w-md text-base sm:text-lg leading-relaxed">
          Claim files with your team and coding agents. Get an alert when two people start working on the same code.
        </p>
        <div className="mt-10 w-full max-w-sm flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-sm font-medium"><LockKeyhole size={16} aria-hidden /> Sign in to Interlock</h2>
          {error && <Banner tone="error" onDismiss={clearError}>{error}</Banner>}
          {notice && <Banner tone="notice">{notice}</Banner>}
          {!ready.length && (
            <div role="status" className="text-sm leading-relaxed">
              <p>{providers.length ? 'Sign-in is waiting for a provider.' : 'Sign-in is temporarily unavailable.'} Try the interactive example while you wait.</p>
              <button className="primary-action mt-4 w-full" onClick={() => window.location.reload()}>Retry sign-in</button>
            </div>
          )}
          {ready.map(p => (
            <button key={p.id} type="button" onClick={() => signIn(p.id)} disabled={busyProvider !== null}
              className="flex items-center justify-center gap-3 rounded-md h-12 bg-white text-black text-sm font-semibold hover:underline cursor-pointer">
              <ProviderMark id={p.id} />
              {busyProvider === p.id ? 'Signing in…' : p.demo ? 'Use local demo identity' : 'Sign in with ' + p.label}
            </button>
          ))}
          {ready.some(p => p.demo) && <p className="text-xs">Demo identity is available on this computer only.</p>}
        </div>
      </section>
      <ClaimExample />
    </div>
  );
};

// A self-contained illustration. It has no session, workspace or network access.
// Repeating the mark with clipped outlines lets each band cross the other once.
function InterlockMark() {
  return (
    <svg viewBox="0 0 480 290" className="w-full" aria-hidden="true">
      <defs>
        <g id="band" fill="none" stroke="currentColor">
          <rect width="208" height="166" rx="54" stroke="black" strokeWidth="54" />
          {Array.from({length: 13}, (_, i) => {
            const inset = (i - 6) * 4;
            return <rect key={i} x={inset} y={inset} width={208 - inset*2} height={166 - inset*2}
              rx={54 - inset} strokeWidth={1.7} />;
          })}
        </g>
        <clipPath id="crossing"><rect x="92" y="122" width="102" height="84" /></clipPath>
      </defs>
      <g transform="translate(240 145) rotate(-26) translate(-174 -122)">
        <use href="#band" />
        <use href="#band" x="140" y="78" />
        <use href="#band" clipPath="url(#crossing)" />
      </g>
    </svg>
  );
}

function ClaimExample() {
  const [owner, setOwner] = React.useState('Web');
  const [blocked, setBlocked] = React.useState(false);
  return (
    <section id="example" aria-label="Interactive example" className="max-w-lg w-full mx-auto">
      <InterlockMark />
      <div className="mt-6 rounded-xl border border-white/30 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2 font-mono text-xs">
          <span className="eyebrow">Claim example</span>
          <code>src/app.ts</code>
        </div>
        <div className="my-4 grid grid-cols-2 gap-3">
          {['Web', 'Phone'].map(device => (
            <button key={device} onClick={() => {
              setBlocked(Boolean(owner && owner !== device));
              if (!owner || owner === device) setOwner(owner ? '' : device);
            }} className={`flex items-center justify-center gap-2 py-3 rounded-md border text-sm ${owner === device ? 'bg-white border-white text-black' : 'border-white/40 hover:border-white'}`}>
              {device === 'Web' ? <Monitor size={16} /> : <Smartphone size={16} />}
              {device} · {owner === device ? 'Release' : 'Claim'}
            </button>
          ))}
        </div>
        <p className="text-sm" role="status">
          {blocked ? 'Conflict. Release the file on ' + owner + ' first.' : owner ? owner + ' holds the claim.' : 'Available to either device.'}
        </p>
      </div>
    </section>
  );
}
