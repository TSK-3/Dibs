import { parseClaims, parseLiveTicket, socketProtocols, type Claim, type Intent, type LiveTicket, type Pairing } from './protocol.ts';

export type Status = 'connecting' | 'online' | 'reconnecting' | 'revoked';

export interface LiveState {
  workspaceName: string;
  userId: string;
  claims: Claim[];
}

export type OnlineEvent = { type: 'claim'; scope: string } | { type: 'release'; scope: string };
export type Notice = { message: string; collision?: boolean };

export function connectWorkspace(
  pairing: Pairing,
  callbacks: { status: (status: Status) => void; state: (state: LiveState) => void; notice: (notice: Notice) => void; busy: (busy: boolean) => void },
  { allowDev = false, fetchImpl = fetch }: { allowDev?: boolean; fetchImpl?: typeof fetch } = {},
) {
  let stopped = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let ackDeadline: ReturnType<typeof setTimeout> | undefined;
  let opening: AbortController | undefined;
  let attempts = 0;
  let ticket: LiveTicket | undefined;
  let active = false;
  let pending: OnlineEvent | undefined;

  function clearPending() {
    clearTimeout(ackDeadline);
    pending = undefined;
    callbacks.busy(false);
  }

  function drop() {
    active = false;
    clearTimeout(refresh);
    clearTimeout(deadline);
    if (pending) {
      clearPending();
      callbacks.notice({ message: 'Connection dropped before confirmation. Check live claims before trying again.' });
    }
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try { socket.close(); } catch { /* already disconnected */ }
      socket = undefined;
    }
  }

  function later() {
    if (stopped) return;
    drop();
    callbacks.status('reconnecting');
    clearTimeout(retry);
    const delay = Math.min(30_000, 1_000 * (2 ** Math.min(attempts++, 5)));
    retry = setTimeout(() => void open(), delay + Math.floor(Math.random() * 350));
  }

  function send(payload: object) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try { socket.send(JSON.stringify(payload)); return true; } catch { return false; }
  }

  function handle(msg: any) {
    if (!ticket || typeof msg?.type !== 'string') return;
    if (msg.type === 'state') {
      if (msg.user_id !== ticket.userId || msg.team_id !== ticket.teamId) { later(); return; }
      if (!active) {
        active = true;
        clearTimeout(deadline);
        attempts = 0;
        callbacks.status('online');
      }
      callbacks.state({ workspaceName: ticket.workspaceName, userId: ticket.userId, claims: parseClaims(msg.team_claims) });
    } else if (msg.type === 'claims_changed' || msg.type === 'claim_expired') {
      clearTimeout(refresh);
      refresh = setTimeout(() => send({ type: 'request_state' }), 125);
    } else if (msg.type === 'interrupt') {
      if (pending?.type === 'claim' && msg.scope === pending.scope) clearPending();
      callbacks.notice({ message: typeof msg.message === 'string' ? msg.message : 'A teammate is working on this scope.', collision: true });
    } else if (pending && msg.type === 'ack' && pending.type === 'claim' && msg.scope === pending.scope) {
      clearPending();
      callbacks.notice({ message: 'Claim published to your workspace.' });
    } else if (pending && msg.type === 'complete_ack' && pending.type === 'release' && msg.scope === pending.scope) {
      clearPending();
      callbacks.notice({ message: msg.status === 'released' ? 'Claim released.' : 'That claim is already gone.' });
    } else if (pending && msg.type === 'error') {
      clearPending();
      callbacks.notice({ message: typeof msg.message === 'string' ? msg.message : 'The server declined that action.' });
    }
  }

  async function open() {
    if (stopped) return;
    const attempt = new AbortController();
    opening = attempt;
    const requestTimeout = setTimeout(() => attempt.abort(), 8_000);
    try {
      const target = `${pairing.origin}/api/mobile/live-ticket`;
      const response = await fetchImpl(target, {
        method: 'POST', credentials: 'omit', redirect: 'error', signal: attempt.signal,
        headers: { Authorization: `Bearer ${pairing.token}`, Accept: 'application/json' },
      });
      if (stopped) return;
      if (response.status === 401 || response.status === 403) {
        callbacks.status('revoked');
        callbacks.notice({ message: 'This phone key expired or was revoked. Forget it and pair again from the web dashboard.' });
        return;
      }
      if (!response.ok) throw new Error('Workspace service unavailable');
      ticket = parseLiveTicket(await response.json(), pairing, allowDev);
      if (stopped) return;
      const next = new WebSocket(ticket.wsUrl, socketProtocols(ticket.ticket));
      socket = next;
      deadline = setTimeout(later, 9_000);
      next.onmessage = (event) => {
        if (stopped || socket !== next || typeof event.data !== 'string') return;
        let data: any;
        try { data = JSON.parse(event.data); } catch { return; }
        handle(data);
      };
      next.onerror = next.onclose = () => {
        if (!stopped && socket === next) later();
      };
    } catch {
      if (!stopped) later();
    } finally {
      clearTimeout(requestTimeout);
      if (opening === attempt) opening = undefined;
    }
  }

  callbacks.status('connecting');
  void open();
  const post = (event: OnlineEvent, payload: object) => {
    if (!active || pending || !ticket) return false;
    pending = event;
    if (!send({ ...payload, user_id: ticket.userId })) { pending = undefined; return false; }
    callbacks.busy(true);
    ackDeadline = setTimeout(() => {
      clearPending();
      callbacks.notice({ message: 'No confirmation received. Check live claims before trying again.' });
      send({ type: 'request_state' });
    }, 8_000);
    return true;
  };
  return {
    claim: (intent: Intent) => post({ type: 'claim', scope: intent.scope }, { type: 'post_intent', ...intent, timestamp: Date.now() }),
    release: (scope: string) => post({ type: 'release', scope }, { type: 'complete_intent', scope }),
    close() {
      stopped = true;
      opening?.abort();
      clearTimeout(retry);
      drop();
    },
  };
}
