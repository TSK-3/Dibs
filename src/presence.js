// src/presence.js — live roster of connected clients per team.
//
// The claim store answers "who holds what"; presence answers "who is HERE".
// The web console renders the roster so joining agents appear instantly, and
// every roster change is broadcast to the whole team as a `roster` message.
export function createPresence({ logger = console, activityTtlMs = 120_000, maxRecent = 500 } = {}) {
  const teams = new Map(); // teamId → Map<userId, entry>
  // HTTP MCP is stateless. Track recent requests separately from open sockets.
  const recent = new Map();
  const subscribers = new Set(); // fn({ teamId, agents })

  const notify = (teamId) => {
    const agents = roster(teamId);
    for (const fn of subscribers) {
      try {
        fn({ teamId, agents });
      } catch (err) {
        logger.warn?.(`[presence] subscriber failed: ${err?.message ?? err}`);
      }
    }
  };

  function join(entry) {
    if (!entry?.team_id || !entry?.user_id) return;
    let members = teams.get(entry.team_id);
    if (!members) {
      members = new Map();
      teams.set(entry.team_id, members);
    }
    const key = `${entry.user_id}::${entry.client ?? 'client'}`;
    const existing = members.get(key);
    const next = { ...entry };
    if (existing && existing.sockets > 0) {
      // Multi-device friendly: bump the socket count instead of resetting the clock.
      next.sockets = existing.sockets + 1;
      next.connected_at = existing.connected_at;
    } else {
      next.sockets = (existing?.sockets ?? 0) + 1;
    }
    members.set(key, next);
    notify(entry.team_id);
  }

  function leave(teamId, userId, client) {
    const members = teams.get(teamId);
    if (!members) return false;
    const key = client ? `${userId}::${client}` : [...members.keys()].find((id) => id.startsWith(`${userId}::`));
    const existing = members.get(key);
    if (!existing) return false;
    if (existing.sockets > 1) {
      existing.sockets -= 1; // another device is still here
    } else {
      members.delete(key);
      if (members.size === 0) teams.delete(teamId);
    }
    notify(teamId);
    return true;
  }

  function recordActivity(entry, now = Date.now()) {
    const key = `${entry.team_id}::${entry.user_id}`;
    recent.delete(key);
    recent.set(key, { ...entry, last_seen_at: now });
    if (recent.size > maxRecent) {
      const [oldestKey, oldest] = recent.entries().next().value;
      recent.delete(oldestKey);
      if (oldest.team_id !== entry.team_id) notify(oldest.team_id);
    }
    notify(entry.team_id);
  }

  function pruneActivity(now = Date.now()) {
    const expiredTeams = new Set();
    for (const [key, entry] of recent) {
      if (now - entry.last_seen_at >= activityTtlMs) {
        recent.delete(key);
        expiredTeams.add(entry.team_id);
      }
    }
    for (const teamId of expiredTeams) notify(teamId);
  }

  function roster(teamId) {
    const sockets = [...(teams.get(teamId)?.values() ?? [])].map(({ sockets, ...entry }) => entry);
    const activity = [...recent.values()].filter((entry) => entry.team_id === teamId);
    return [...sockets, ...activity];
  }

  function count() {
    let n = 0;
    for (const members of teams.values()) n += members.size;
    return n;
  }

  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  return { join, leave, recordActivity, pruneActivity, roster, count, subscribe };
}
