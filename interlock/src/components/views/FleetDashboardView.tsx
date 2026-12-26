// src/components/views/FleetDashboardView.tsx — Step 3: the live control room.
// Live values come from the WebSocket backend. When a workspace has no live
// traffic yet, clearly labeled demo values keep the dashboard useful for demos.
import { FleetRoster } from '../FleetRoster';
import React, { useEffect, useMemo, useState } from 'react';
import { useLive, LiveClaim, WireTraceEntry } from '../../state/LiveContext';
import { useWorkspace } from '../../state/WorkspaceContext';

interface FleetDashboardViewProps {
  onNavigate?: never; // reserved for future drill-downs
}

const heldFor = (receivedAt?: number) => {
  if (!receivedAt) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - receivedAt) / 1000));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
};

const counter = (stats: ReturnType<typeof useLive>['stats'], name: string): number => {
  const value = stats?.counters?.[name];
  return typeof value === 'number' ? value : 0;
};

/**
 * Re-render once per second so the "Held" durations in the scope matrix count
 * up live (and the demo feels alive). Pauses when the tab is hidden.
 */
const useClockTick = (enabled: boolean): number => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return tick;
};

export const FleetDashboardView: React.FC<FleetDashboardViewProps> = () => {
  const { status, roster, claims, trace, stats, claim, release, check, userId, interrupt, dismissInterrupt } = useLive();
  const { activeWorkspace } = useWorkspace();
  const [filter, setFilter] = useState<'all' | 'mine'>('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [notifyState, setNotifyState] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [newScope, setNewScope] = useState('auth');
  const [newSummary, setNewSummary] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const demoRoster = [
    { user_id: 'demo-alex', team_id: activeWorkspace?.id ?? 'demo', connected_at: Date.now() - 180000, client: 'web-console' },
    { user_id: 'demo-sam', team_id: activeWorkspace?.id ?? 'demo', connected_at: Date.now() - 92000, client: 'cli-agent' },
  ];
  const demoClaims: LiveClaim[] = [
    {
      scope: 'auth/session.ts',
      user_id: 'demo-alex',
      summary: 'Refresh session rotation',
      rationale: 'Keep token refresh changes isolated.',
      timestamp: Date.now() - 420000,
      received_at: Date.now() - 420000,
    },
    {
      scope: 'workspace/members',
      user_id: 'demo-sam',
      summary: 'Add member presence sync',
      rationale: 'Show joins immediately to the owner.',
      timestamp: Date.now() - 155000,
      received_at: Date.now() - 155000,
    },
  ];
  const demoTrace: WireTraceEntry[] = [
    { id: 'demo-1', at: '12:04:18.204', type: 'roster', severity: 'info' as const, payload: { user_id: 'demo-sam', status: 'connected' } },
    { id: 'demo-2', at: '12:03:51.882', type: 'ack', severity: 'info' as const, payload: { scope: 'workspace/members' } },
    { id: 'demo-3', at: '12:02:09.417', type: 'scope_status', severity: 'warn' as const, payload: { scope: 'auth/session.ts', available: true } },
  ];
  const tick = useClockTick(claims.length > 0); // eslint-disable-line @typescript-eslint/no-unused-vars
  void tick;
  const [showingDemoData, setShowingDemoData] = useState(false);
  useEffect(() => { setShowingDemoData(false); }, [activeWorkspace?.id]);
  const displayRoster = showingDemoData ? demoRoster : roster;
  const displayClaims = showingDemoData ? demoClaims : claims;
  const displayTrace = showingDemoData ? demoTrace : trace;
  const displayStats = showingDemoData
    ? { uptime_ms: 420000, counters: { conflicts_detected_total: 2, interrupts_sent_total: 7 }, gauges: {} }
    : stats;

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const visibleClaims = useMemo(
    () => (filter === 'mine' ? displayClaims.filter((c) => c.user_id === userId) : displayClaims),
    [displayClaims, filter, userId],
  );

  // Group claims by scope so a scope held by multiple agents reads as SHARED.
  const matrixRows = useMemo(() => {
    const byScope = new Map<string, LiveClaim[]>();
    for (const c of displayClaims) {
      const list = byScope.get(c.scope) ?? [];
      list.push(c);
      byScope.set(c.scope, list);
    }
    return [...byScope.entries()].map(([scope, holders]) => ({
      scope,
      holders,
      lockType: holders.length > 1 ? 'SHARED' : 'EXCLUSIVE',
    }));
  }, [displayClaims]);

  const statsCards = [
    { label: 'Agents online', value: displayRoster.filter((agent) => agent.client !== 'web-console' && !('last_seen_at' in agent)).length },
    { label: 'Active claims', value: displayClaims.length },
    { label: 'Conflicts', value: displayStats ? counter(displayStats, 'conflicts_detected_total') : '—' },
    { label: 'Alerts sent', value: displayStats ? counter(displayStats, 'interrupts_sent_total') : '—' },
  ];

  const handleBroadcast = () => {
    const scope = newScope.trim().toLowerCase();
    if (status !== 'online' || showingDemoData) return triggerToast('Reconnect to your workspace to claim a scope.');
    if (!scope) return triggerToast('Enter a scope to claim.');
    if (!newSummary.trim()) return triggerToast('Add a short summary of the intent.');
    claim(scope, newSummary.trim(), newRationale.trim());
    setShowClaimModal(false);
    setNewSummary('');
    setNewRationale('');
    triggerToast(`Broadcasting intent on "${scope}"…`);
  };

  return (
    <div className="page">
      {/* Toast */}
      {toastMessage && (
        <div role="status" className="fixed top-20 right-5 max-w-[90vw] z-[70] bg-white text-black font-medium text-xs px-4 py-3 rounded-md flex items-center gap-2 border border-white">
          <span className="material-symbols-outlined text-[18px]">check_circle</span>
          <span>{toastMessage}</span>
        </div>
      )}

      {/* THE interrupt moment (PRD §2/§3.3): an overlapping claim just landed on
          this user. Full-screen, unmissable — the web equivalent of the phone
          buzz. Dismiss to acknowledge. */}
      {interrupt && (
        <div role="alertdialog" aria-modal="true" aria-label="Overlapping work" className="fixed inset-0 z-[60] bg-black backdrop-blur-md flex items-center justify-center p-6">
          <div className="w-full max-w-lg bg-black border-2 border-white rounded-xl p-5 sm:p-8 flex flex-col gap-5 text-center">
            <div className="mx-auto w-16 h-16 rounded-full border border-white flex items-center justify-center">
              <span className="material-symbols-outlined text-white text-[36px]">notification_important</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs text-white uppercase tracking-widest">Overlapping work</span>
              <h2 className="text-2xl text-white font-semibold leading-snug">
                {interrupt.from_user} is already working on{' '}
                <span className="font-mono text-white">{interrupt.scope}</span>
              </h2>
              <p className="text-sm text-white leading-relaxed">{interrupt.message}</p>
              {interrupt.summary ? (
                <p className="text-xs text-white font-mono mt-1 break-words">“{interrupt.summary}”</p>
              ) : null}
            </div>
            <button
              onClick={dismissInterrupt}
              autoFocus
              className="mt-2 w-full py-4 bg-white text-black font-semibold text-sm rounded-md transition-colors cursor-pointer"
            >
              Got it — I'll pick different work
            </button>
          </div>
        </div>
      )}

      <div className="flex items-end flex-wrap justify-between gap-5">
        <div className="page-heading">
          <span className="eyebrow">{activeWorkspace?.name}</span>
          <h1 className="page-title">{showingDemoData ? 'Example dashboard' : 'Dashboard'}</h1>
          <button className="text-sm subtle-action" onClick={() => {
            setShowingDemoData(!showingDemoData);
            setFilter('all');
          }}>{showingDemoData ? 'Return to live workspace' : 'View example data'}</button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Filter claims"
            value={filter}
            onChange={(e) => setFilter(e.target.value as 'all' | 'mine')}
            className="bg-black border border-white/30 text-white font-mono text-xs px-3 py-2.5 rounded-md focus:outline-none cursor-pointer"
          >
            <option value="all">All claims ({displayClaims.length})</option>
            <option value="mine">My claims</option>
          </select>

          {notifyState === 'default' && !showingDemoData && status === 'online' ? (
            <button
              onClick={async () => {
                try {
                  const result = await Notification.requestPermission();
                  setNotifyState(result);
                  if (result === 'granted') triggerToast('Interrupts will now reach you even in a background tab.');
                } catch {
                  /* denied or unsupported — the in-app overlay still fires */
                }
              }}
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-black text-white hover:text-white text-xs font-mono rounded-md border border-white/40 hover:border-white transition-colors cursor-pointer"
              title="Browser notifications land even when this tab is in the background"
            >
              <span className="material-symbols-outlined text-[16px]">notifications_active</span>
              <span>Enable alerts</span>
            </button>
          ) : null}

          <button
            onClick={() => setShowClaimModal(true)}
            disabled={showingDemoData || status !== 'online'}
            title={showingDemoData ? 'Return to live workspace to claim' : status !== 'online' ? 'Waiting for connection' : 'Claim a scope'}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-white text-black font-semibold text-xs font-mono rounded-md transition-colors cursor-pointer disabled:border-dashed disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
            <span>Claim Scope</span>
          </button>
        </div>
      </div>

      {/* Server counters are optional on hosts that only expose the live socket. */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-y-6 border-y border-white/25 py-6">
        {statsCards.map((card) => (
          <div key={card.label} className="px-4 sm:px-7 border-l border-white/25 first:border-none">
            <span className="font-mono text-xs text-white uppercase">{card.label}</span>
            <div className="mt-4">
              <span className="text-4xl sm:text-5xl font-medium tabular-nums tracking-tight">{card.value}</span>

            </div>
          </div>
        ))}
      </div>

      {!showingDemoData && <FleetRoster />}

      {/* Scope matrix — live team claims */}
      <div className="panel">
        <div className="flex items-center justify-between pb-2 border-b border-white/20">
          <h2 className="text-base font-semibold text-white">Claims</h2>
          <span className="text-xs font-mono text-white">{matrixRows.length} active {matrixRows.length === 1 ? 'scope' : 'scopes'}</span>
        </div>

        {visibleClaims.length === 0 ? (
          <div className="p-4 bg-black border border-white/20 rounded-md font-mono text-xs text-white">
            {status === 'online'
              ? filter === 'mine' ? 'You have no active claims.' : 'No active claims. Claim a scope to let your team know what you’re editing.'
              : 'Waiting for a live mesh connection…'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="claim-table w-full text-left text-sm">
              <thead>
                <tr className="text-white border-b border-white/20">
                  <th className="py-3 px-3">Scope</th>
                  <th className="py-3 px-3">Holder</th>
                  <th className="py-3 px-3">Intent</th>
                  <th className="py-3 px-3">Lock</th>
                  <th className="py-3 px-3">Held</th>
                  <th className="py-3 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/20 text-white">
                {visibleClaims.map((row) => {
                  const mine = row.user_id === userId;
                  return (
                    <tr key={`${row.scope}::${row.user_id}`} className="hover:bg-white/10 transition-colors">
                      <td data-label="Scope" className="py-3.5 px-3 font-semibold text-white">{row.scope}</td>
                      <td data-label="Holder" className="py-3.5 px-3 text-white">
                        {row.user_id}
                        {mine ? ' (you)' : ''}
                      </td>
                      <td data-label="Intent" className="py-3.5 px-3 text-white max-w-[240px] break-words">{row.summary}</td>
                      <td data-label="Lock" className="py-3.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            mine ? 'bg-white text-black' : 'bg-black text-white'
                          }`}
                        >
                          {mine ? 'MINE' : 'HELD'}
                        </span>
                      </td>
                      <td data-label="Held" className="py-3.5 px-3 text-white">{heldFor(row.received_at)}</td>
                      <td data-label="Action" className="py-3.5 px-3 text-right">
                        {showingDemoData ? <span>Example</span> : mine ? (
                          <button
                            onClick={() => {
                              release(row.scope);
                              triggerToast(`Releasing ${row.scope}…`);
                            }}
                            className="px-3 py-1 bg-black hover:bg-white/10 text-white rounded text-xs transition-colors cursor-pointer border border-white/30"
                          >
                            Release
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              check(row.scope);
                              triggerToast(`Inspecting ${row.scope} — see the event log.`);
                            }}
                            className="px-3 py-1 bg-black hover:bg-white/10 text-white rounded text-xs transition-colors cursor-pointer border border-white/30"
                          >
                            Inspect
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live wire trace */}
      <div className="panel">
        <div className="flex items-center justify-between pb-2 border-b border-white/20">
          <h2 className="text-base font-semibold text-white">Event log</h2>
          <span className="font-mono text-[11px] text-white">Newest first · {displayTrace.length}</span>
        </div>
        <div className="flex flex-col max-h-80 overflow-y-auto">
          {displayTrace.length === 0 ? (
            <span className="py-4 text-center font-mono text-xs text-white">No traffic yet.</span>
          ) : (
            displayTrace.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-start gap-3 py-2 font-mono text-xs">
                <span className="text-white shrink-0">{entry.at}</span>
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded ${
                    entry.severity === 'crit'
                      ? 'bg-white text-black font-bold'
                      : entry.severity === 'warn'
                        ? 'border border-white'
                        : 'bg-black text-white'
                  }`}
                >
                  {entry.type}
                </span>
                <span className="min-w-0 break-all">
                  {entry.type === 'interrupt'
                    ? `${entry.payload.from_user ?? '?'} → ${entry.payload.message ?? ''}`
                    : entry.type === 'ack'
                      ? `claimed ${entry.payload.scope ?? ''}`
                      : entry.type === 'scope_status'
                        ? `${String(entry.payload.scope ?? '')} ${
                            entry.payload.available
                              ? 'available'
                              : `held by ${Array.isArray(entry.payload.claimed_by_others) ? (entry.payload.claimed_by_others as string[]).join(', ') : 'others'}`
                          }`
                        : JSON.stringify(entry.payload).slice(0, 120)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Claim modal — real post_intent */}
      {showClaimModal && (
        <div role="dialog" aria-modal="true" aria-label="Claim a scope" onKeyDown={e => { if (e.key === 'Escape') setShowClaimModal(false); }} className="fixed inset-0 z-50 bg-black/70 overflow-y-auto backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md my-auto bg-black border border-white/30 rounded-xl p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between pb-2 border-b border-white/30">
              <h3 className="text-white font-semibold text-lg">Claim a Scope</h3>
              <button aria-label="Close" onClick={() => setShowClaimModal(false)} className="text-white hover:text-white cursor-pointer">
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <p className="text-xs text-white leading-relaxed">
              Describe the file or module you’re editing. Both people get an alert if their work overlaps.
            </p>

            <div className="flex flex-col gap-4 font-mono text-xs">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="claim-Scope" className="text-white uppercase text-[11px]">Scope (module or module/file)</label>
                <input
                  id="claim-Scope" type="text" autoFocus
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value)}
                  placeholder="auth or auth/login.tsx"
                  className="bg-black border border-white/40 rounded-md p-3 text-white outline-none focus:border-white"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="claim-Summary" className="text-white uppercase text-[11px]">Summary</label>
                <input
                  id="claim-Summary" type="text"
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Refactor token validation"
                  className="bg-black border border-white/40 rounded-md p-3 text-white outline-none focus:border-white"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="claim-Rationale" className="text-white uppercase text-[11px]">Rationale (optional)</label>
                <input
                  id="claim-Rationale" type="text"
                  value={newRationale}
                  onChange={(e) => setNewRationale(e.target.value)}
                  placeholder="Simplify the authorization flow"
                  className="bg-black border border-white/40 rounded-md p-3 text-white outline-none focus:border-white"
                />
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-3 border-t border-white/30">
              <button
                onClick={() => setShowClaimModal(false)}
                className="px-4 py-2 bg-black text-white hover:text-white rounded-md text-xs font-mono cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleBroadcast}
                className="px-5 py-2.5 bg-white text-black font-semibold rounded-md text-xs font-mono cursor-pointer"
              >
                Publish claim
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FleetDashboardView;
