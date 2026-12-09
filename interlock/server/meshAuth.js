// Shared by the identity server and the live mesh. Keep it dependency-free so
// each deployment can install only its own package.
import { createSessionCodec } from './session.js';

export const MESH_PROTOCOL = 'interlock.v1';
const TICKET_PREFIX = 'il-ticket.';
export const MESH_TICKET_TTL_MS = 5 * 60_000;
const ISSUER = 'interlock-live-mesh';
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const validId = (value) => typeof value === 'string' && ID.test(value);

export function createMeshAuth(secret, { clock = Date.now } = {}) {
  if (!secret) return null;
  if (secret.trim().length < 32) throw new Error('MESH_TICKET_SECRET must be at least 32 characters');
  const codec = createSessionCodec({ secret, ttlMs: MESH_TICKET_TTL_MS, issuer: ISSUER, clock });
  return {
    issue({ userId, teamId }) {
      if (!validId(userId) || !validId(teamId)) throw new Error('Invalid mesh identity');
      return codec.issue({ sub: userId, team: teamId }).token;
    },
    fromProtocols(header) {
      if (typeof header !== 'string' || header.length > 2048) return null;
      const offered = header.split(',').map((part) => part.trim());
      const credentials = offered.filter((part) => part.startsWith(TICKET_PREFIX));
      if (offered[0] !== MESH_PROTOCOL || credentials.length !== 1) return null;
      const claims = codec.read(credentials[0].slice(TICKET_PREFIX.length));
      if (claims?.iss !== ISSUER || !validId(claims.sub) || !validId(claims.team)) return null;
      return { userId: claims.sub, teamId: claims.team, expiresAt: claims.exp };
    },
  };
}

export const meshProtocols = (ticket) => [MESH_PROTOCOL, TICKET_PREFIX + ticket];
