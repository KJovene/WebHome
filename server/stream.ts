import { Hono, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { EventStore } from './agents/store.js';
import type { SessionStore } from './auth/sessions.js';
import type { Hub } from './agents/hub.js';
import { computeSessions } from '../shared/agents.js';
import type { DashboardState, LinkGroup, MonitorStatus, VpsSnapshot } from '../shared/types.js';

export interface StateProviders {
  vps(): VpsSnapshot | null;
  monitors(): MonitorStatus[] | null;
  news(): { news: DashboardState['news']; feedErrors: string[] };
  links(): LinkGroup[];
}

/** Stubs used until the pollers (Tasks 7-9) are wired in. */
export const defaultProviders: StateProviders = {
  vps: () => null,
  monitors: () => null,
  news: () => ({ news: { badminton: [], devweb: [], cyber: [] }, feedErrors: [] }),
  links: () => [],
};

export const ACTIVITY_LIMIT = 50;
export const PING_INTERVAL_MS = 25_000;

interface StreamDeps {
  events: EventStore;
  hub: Hub;
  providers: StateProviders;
  requireSession: MiddlewareHandler;
  sessions: SessionStore;
}

export function createStreamRoutes({ events, hub, providers, requireSession, sessions }: StreamDeps): Hono {
  const routes = new Hono();

  routes.get('/state', requireSession, (c) => {
    const now = Date.now();
    const all = events.forActiveSessions(now);
    const agents = computeSessions(all, now);
    const ids = new Set(agents.map((a) => a.sessionId));
    const activity = all
      .filter((e) => ids.has(e.sessionId))
      .sort((a, b) => b.ts - a.ts || b.id - a.id)
      .slice(0, ACTIVITY_LIMIT);
    const { news, feedErrors } = providers.news();
    const state: DashboardState = {
      now, agents, activity,
      monitors: providers.monitors(),
      vps: providers.vps(),
      news, feedErrors,
      links: providers.links(),
    };
    return c.json(state);
  });

  routes.get('/stream', requireSession, (c) =>
    streamSSE(c, async (stream) => {
      const sessionId = c.get('sessionId' as never) as string;
      let wake: () => void = () => {};
      const aborted = new Promise<void>((resolve) => { wake = resolve; });
      let off: () => void = () => {};
      const unsubscribe = () => { const f = off; off = () => {}; f(); };
      stream.onAbort(() => { unsubscribe(); wake(); });

      // Writes are chained so concurrent publishes never interleave on the wire.
      let chain: Promise<unknown> = Promise.resolve();
      off = hub.subscribe((m) => {
        chain = chain
          .then(() => stream.writeSSE({
            event: m.type,
            data: JSON.stringify(m),
            ...(m.type === 'agents' && { id: String(m.event.id) }),
          }))
          .catch(() => {});
      });

      // Flush headers right away so clients see the stream as open.
      await stream.write(': connected\n\n');

      // The stream outlives the request that authenticated it, so re-check on every tick.
      while (!stream.aborted) {
        let timer: NodeJS.Timeout | undefined;
        const tick = new Promise<void>((resolve) => { timer = setTimeout(resolve, PING_INTERVAL_MS); });
        await Promise.race([tick, aborted]);
        clearTimeout(timer);
        if (stream.aborted) break;
        if (!sessions.validate(sessionId)) break;
        await stream.write(': ping\n\n').catch(() => {});
      }
      unsubscribe();
    }),
  );

  return routes;
}
