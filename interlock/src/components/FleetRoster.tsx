import { useLive } from '../state/LiveContext';

export function FleetRoster() {
  const { status, roster } = useLive();
  const agents = roster.filter((agent) => agent.client !== 'web-console');

  return (
    <section className="panel" aria-labelledby="fleet-roster">
      <h2 id="fleet-roster" className="text-xl font-semibold">Agent roster</h2>
      {agents.length ? (
        <ul className="mt-3 divide-y divide-white/10">
          {agents.map((agent) => (
            <li key={`${agent.client}:${agent.user_id}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <span className="break-all text-white font-medium">{agent.user_id}</span>
              <span className="text-[#c7c7c7]">{agent.last_seen_at ? 'MCP · Recently active' : 'Connected'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-[#a5a5a5]" role="status">
          {status === 'online' ? 'No agents have joined this workspace yet.' : 'Waiting for the fleet connection…'}
        </p>
      )}
    </section>
  );
}
