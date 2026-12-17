import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { createAuth } from './auth/routes.js';
import type { SessionStore } from './auth/sessions.js';
import { EventStore } from './agents/store.js';
import { Hub } from './agents/hub.js';
import { createEventRoutes } from './agents/routes.js';
import { createStreamRoutes, defaultProviders, type StateProviders } from './stream.js';

export interface AppDeps {
  config: Config;
  db: Db;
  /** Shared instances; created here when omitted (tests). index.ts passes its own to share them. */
  hub?: Hub;
  events?: EventStore;
  sessions?: SessionStore;
  /** Snapshot data sources; empty stubs until the pollers are wired. */
  providers?: StateProviders;
}

const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/** Sets the exact security headers on every response (including 404s and errors). */
const securityHeaders = secureHeaders({
  contentSecurityPolicy: undefined,
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: false,
  originAgentCluster: false,
  referrerPolicy: 'no-referrer',
  strictTransportSecurity: 'max-age=31536000',
  xContentTypeOptions: 'nosniff',
  xFrameOptions: 'DENY',
  xDnsPrefetchControl: false,
  xDownloadOptions: false,
  xPermittedCrossDomainPolicies: false,
  xXssProtection: false,
});

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('Content-Security-Policy', CSP);
  });
  app.use('*', securityHeaders);

  app.get('/api/health', (c) => c.json({ ok: true }));

  const hub = deps.hub ?? new Hub();
  const events = deps.events ?? new EventStore(deps.db);

  const auth = createAuth(deps);
  app.route('/api', auth.routes);
  // Public route, authenticated by the Bearer agent token instead of the session cookie.
  app.route('/api', createEventRoutes({ config: deps.config, events, hub }));
  app.route('/api', createStreamRoutes({
    events, hub, providers: deps.providers ?? defaultProviders, requireSession: auth.requireSession, sessions: auth.sessions,
  }));
  // Later tasks mount route modules here and guard them with auth.requireSession.

  return app;
}
