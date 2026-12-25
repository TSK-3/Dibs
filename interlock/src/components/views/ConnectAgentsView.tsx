// src/components/views/ConnectAgentsView.tsx — Step 2: a REAL agent mesh.
// The roster is live WebSocket presence from the live-interrupt backend; every
// launcher card runs an actual agent client (scripts/agent.mjs) that connects,
// posts an intent, and shows up here within a second.
import React, { useState } from 'react';
import { NavigationPath } from '../../types';
import { useLive } from '../../state/LiveContext';
import { useWorkspace } from '../../state/WorkspaceContext';

interface ConnectAgentsViewProps {
  onNavigate: (path: NavigationPath) => void;
}

export const ConnectAgentsView: React.FC<ConnectAgentsViewProps> = ({ onNavigate }) => {
  const { activeWorkspace } = useWorkspace();
  const { status, roster, userId } = useLive();
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id ?? '<workspace-id>';
  const connectedCount = roster.length;

  const launchers = [
    {
      id: 'cursor',
      name: 'Cursor / Composer',
      icon: 'edit',
      command: `node scripts/agent.mjs --user cursor-ide --team ${workspaceId} --scope auth --summary "Refactoring token validation middleware"`,
    },
    {
      id: 'claude',
      name: 'Claude Code CLI',
      icon: 'terminal',
      command: `node scripts/agent.mjs --user claude-cli --team ${workspaceId} --scope ml --summary "Running the local verification runner"`,
    },
    {
      id: 'copilot',
      name: 'GitHub Copilot',
      icon: 'smart_toy',
      command: `node scripts/agent.mjs --user copilot-agent --team ${workspaceId} --scope ui --summary "Wiring the interrupt-dismiss flow"`,
    },
    {
      id: 'mcp',
      name: 'Custom MCP / automation',
      icon: 'api',
      command: `node scripts/agent.mjs --user mcp-bot --team ${workspaceId} --scope infra --summary "Nightly dependency scan"`,
    },
  ];

  const copyCommand = async (id: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      setCopiedCommand('failed-' + id);
      return;
    }
    setCopiedCommand(id);
    setTimeout(() => setCopiedCommand(null), 2000);
  };

  return (
    <div className="page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="page-heading">
          <span className="eyebrow">{activeWorkspace?.name}</span>
          <h1 className="page-title">Agents</h1>
          <p>See who's connected and pair your editor with this workspace.</p>
        </div>
        <button className="primary-action" onClick={() => onNavigate('pair-agent')}>Pair an agent</button>
      </div>

      {/* LIVE roster — real presence from the WebSocket backend */}
      <div className="panel">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <span className="text-xs font-mono text-white uppercase tracking-wider">Connected ({connectedCount})</span>
          <span className="font-mono text-[11px] text-white">{status}</span>
        </div>

        {roster.length === 0 ? (
          <div className="p-4 bg-black border border-white/20 rounded-md font-mono text-xs text-white">
            {status === 'online'
              ? 'No agents on the mesh yet — launch one of the clients below.'
              : 'Waiting for a live mesh connection…'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {roster.map((agent) => (
              <div
                key={agent.user_id}
                className="p-3 bg-black rounded-md border border-white/20 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      agent.user_id === userId ? 'bg-white animate-pulse' : 'bg-white'
                    }`}
                  ></span>
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-mono text-white truncate">
                      {agent.user_id}
                      {agent.user_id === userId ? ' (you · this console)' : ''}
                    </span>
                    <span className="text-[11px] font-mono text-white">
                      joined {new Date(agent.connected_at).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-black border border-white/30 text-white shrink-0">
                  {agent.client ?? 'client'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Launchers — real CLI commands */}
      <div className="flex flex-col gap-5">
        <h2 className="text-lg text-white font-medium">Example commands</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {launchers.map((launcher) => (
            <div key={launcher.id} className="panel">
              <div className="flex flex-wrap gap-3 items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-black border border-white/30 rounded-md">
                    <span className="material-symbols-outlined text-white text-[20px]">{launcher.icon}</span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{launcher.name}</h3>
                </div>
                <button
                  onClick={() => copyCommand(launcher.id, launcher.command)}
                  className="px-3 py-1.5 bg-black hover:bg-white/10 text-white text-xs font-mono rounded-lg transition-colors cursor-pointer border border-white/40"
                >
                  {copiedCommand === launcher.id ? 'Copied!' : copiedCommand === 'failed-' + launcher.id ? 'Select text to copy' : 'Copy command'}
                </button>
              </div>
              <code className="block p-3 bg-black border border-white/20 rounded-md text-[11px] sm:text-xs font-mono text-white leading-relaxed break-all select-all">
                {launcher.command}
              </code>
              <p className="text-[11px] text-white font-mono">
                Run from the repository root with a compatible local server. For authenticated access, use Pairing.
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Proceed banner */}
      <div className="p-6 bg-black border border-white/30 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-white">Workspace activity</h3>
          <p className="text-xs sm:text-sm text-white mt-0.5">
            Check active claims and review conflicts on the dashboard.
          </p>
        </div>

        <button
          onClick={() => onNavigate('agent-fleet-dashboard')}
          className="w-full sm:w-auto px-6 py-3.5 bg-white text-black font-semibold text-sm rounded-md hover:underline transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>Open dashboard</span>
          <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
        </button>
      </div>
    </div>
  );
};

export default ConnectAgentsView;
