import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Config } from '../config.js';
import type { EventStore } from './store.js';
import type { Hub } from './hub.js';
import { incomingEventSchema } from './schema.js';
import { computeSessions } from '../../shared/agents.js';

const SESSIONS_WINDOW_MS = 2 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export const EVENTS_MAX_BYTES = 8 * 1024;

const sha256 = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time compare; hashing first makes both buffers the same length. */
function tokenMatches(header: string | undefined, expected: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  const given = m?.[1] ?? '';
  return timingSafeEqual(sha256(given), sha256(expected)) && given.length > 0;
}

export function createEventRoutes(deps: { config: Config; events: EventStore; hub: Hub }): Hono {
  const routes = new Hono();

  routes.post(
    '/events',
    async (c, next) => {
      if (!tokenMatches(c.req.header('authorization'), deps.config.agentToken)) {
        return c.json({ error: 'unauthorized' }, 401);
      }
      await next();
    },
    bodyLimit({
      maxSize: EVENTS_MAX_BYTES,
      onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    async (c) => {
      const body: unknown = await c.req.json().catch(() => null);
      const parsed = incomingEventSchema.safeParse(body);
      if (!parsed.success) return c.json({ error: 'invalid_event' }, 400);

      for (const incoming of parsed.data) {
        const now = Date.now();
        // A skewed client clock must not pin a session as "working" forever.
        const ts = incoming.ts > now + MAX_CLOCK_SKEW_MS ? now : incoming.ts;
        const event = deps.events.insert({ ...incoming, ts });
        if (event) {
          const agents = computeSessions(deps.events.since(now - SESSIONS_WINDOW_MS), now);
          deps.hub.publish({ type: 'agents', agents, event });
        }
      }
      return c.body(null, 202);
    },
  );

  return routes;
}
