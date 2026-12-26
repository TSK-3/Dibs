import { useState } from 'react';
import { NavigationPath } from '../../types';
import { FleetRoster } from '../FleetRoster';
import { getFleetEndpoint } from '../../live/liveClient';
import { useLive } from '../../state/LiveContext';
import { useWorkspace } from '../../state/WorkspaceContext';

interface ConnectAgentsViewProps {
  onNavigate: (path: NavigationPath) => void;
}

function launchCommand(workspaceId: string) {
  // Encode shell-sensitive URL characters and quote the endpoint (including
  // any query parameters) for POSIX shells and PowerShell.
  const endpoint = getFleetEndpoint().href.replace(/'/g, '%27');
  const pairingEndpoint = new URL('/api/agent/live-ticket', window.location.origin).href;
  return `node interlock-agent.mjs --team ${workspaceId} --auth-url '${pairingEndpoint}' --url '${endpoint}'`;
}

export function ConnectAgentsView({ onNavigate }: ConnectAgentsViewProps) {
  const { activeWorkspace } = useWorkspace();
  const { status } = useLive();
  const [copyStatus, setCopyStatus] = useState('');

  if (!activeWorkspace) return null;
  let command: string | null = null;
  try {
    command = launchCommand(activeWorkspace.id);
  } catch {
    // Surface a configuration problem before presenting an unusable command.
  }

  async function copyCommand(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('Command copied.');
    } catch {
      setCopyStatus('Select and copy the command below.');
    }
  }

  return (
    <div className="page">
      <div>
        <p className="eyebrow mb-2">{activeWorkspace.name}</p>
        <h1 className="page-title">Connect agents</h1>
        <p className="mt-2 text-sm text-[#c7c7c7]">Connect a terminal agent or pair your coding agent with this workspace.</p>
      </div>

      <FleetRoster />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="panel">
          <h2 className="font-semibold text-white">Terminal agent</h2>
          <p className="text-sm text-[#c7c7c7]">
            Copy your token from Pairing and set it as <code>INTERLOCK_TOKEN</code> in your terminal.
            Download the launcher, then run the command in the download folder with Node.js 22 or newer.
          </p>
          {command ? (
            <>
              {status !== 'online' && (
                <p className="text-sm text-[#c7c7c7]" role="status">
                  The console is waiting for the fleet. The agent can join once the fleet endpoint is reachable.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <a href="/interlock-agent.mjs" download="interlock-agent.mjs" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#111111] hover:bg-[#e2e2e2]">
                  Download launcher
                </a>
                <button type="button" onClick={() => void copyCommand(command)} className="rounded-xl border border-white/20 px-4 py-2 text-sm">
                  Copy command
                </button>
              </div>
              <code className="rounded-xl bg-[#101010] p-3 break-all select-all font-mono text-xs leading-relaxed">{command}</code>
              {copyStatus && <p className="text-sm text-[#c7c7c7]" role="status">{copyStatus}</p>}
            </>
          ) : (
            <p className="text-sm text-[#c7c7c7]" role="alert">The fleet endpoint is invalid. Check the console’s WebSocket URL.</p>
          )}
        </section>

        <section className="panel items-start">
          <h2 className="font-semibold text-white">Coding agent</h2>
          <p className="text-sm text-[#c7c7c7]">
            Use this workspace’s MCP link and credentials in Cursor, Claude Code, or another MCP client. Fleet shows MCP agents when they connect or make a request.
          </p>
          <button type="button" onClick={() => onNavigate('pair-agent')} className="rounded-xl border border-white/20 px-4 py-2 text-sm">
            Open pairing settings
          </button>
        </section>
      </div>

      <button type="button" onClick={() => onNavigate('agent-fleet-dashboard')} className="self-start rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-[#111111] hover:bg-[#e2e2e2]">
        Go to Fleet Dashboard
      </button>
    </div>
  );
}
