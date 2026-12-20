import { join } from 'node:path';
import { Hono, type Context } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { createAuth } from './auth/routes.js';
import type { SessionStore } from './auth/sessions.js';
import type { LoginLimiter } from './auth/rateLimit.js';
import { EventStore } from './agents/store.js';
import { Hub } from './agents/hub.js';
import { createEventRoutes } from './agents/routes.js';
import { createStreamRoutes, defaultProviders, type StateProviders } from './stream.js';
import { MEDIA_PATH_PREFIX, createMediaRoutes } from './media/routes.js';
import { MediaStore } from './media/store.js';
import { createDenyList, fetcherWithDeny } from './media/safeFetch.js';

export interface AppDeps {
  config: Config;
  db: Db;
  /** Shared instances; created here when omitted (tests). index.ts passes its own to share them. */
  hub?: Hub;
  events?: EventStore;
  sessions?: SessionStore;
  /** Login failure counts; index.ts passes its own so the hourly purge can sweep it. */
  limiter?: LoginLimiter;
  /** Password check, injectable for tests (defaults to argon2id verify). */
  verifyPassword?: (storedHash: string, pw: string) => Promise<boolean>;
  /** Snapshot data sources; empty stubs until the pollers are wired. */
  providers?: StateProviders;
  /** Built front (Vite output) to serve with an SPA fallback; omitted in dev, where Vite serves it. */
  webRoot?: string;
  /** Article image relay; created on DATA_DIR/media when omitted. index.ts passes its own to purge it. */
  media?: MediaStore;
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
    if (!isMediaHit(c)) c.res.headers.set('Content-Security-Policy', CSP);
  });
  app.use('*', securityHeaders);
  // API answers carry prompts, paths, commands and VPS data: never kept by the browser or a proxy
  // (spec §6.1, « Ordinateur partagé »). Only a served article image keeps its own (private) cache.
  app.use('/api/*', async (c, next) => {
    await next();
    if (!isMediaHit(c)) c.res.headers.set('Cache-Control', 'no-store');
  });
  app.notFound((c) => (isApi(c.req.path) ? c.json({ error: 'not_found' }, 404) : c.text('404 Not Found', 404)));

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
  app.route('/api', createMediaRoutes({
    db: deps.db,
    media: deps.media ?? new MediaStore(join(deps.config.dataDir, 'media'), fetcherWithDeny(createDenyList(deps.config.fetchDeny))),
    requireSession: auth.requireSession,
  }));
  // Later tasks mount route modules here and guard them with auth.requireSession.

  if (deps.webRoot) mountWeb(app, deps.webRoot);

  return app;
}

const isApi = (path: string) => path === '/api' || path.startsWith('/api/');
/** A successful /api/media/:id answer: it sets its own Cache-Control and CSP (media/routes.ts). */
const isMediaHit = (c: Context) => c.req.path.startsWith(MEDIA_PATH_PREFIX) && c.res.status === 200;

/**
 * Public static front: the HTML shell and bundles hold no data (everything comes from /api,
 * which requires a session). Unknown non-API GET paths get index.html (client-side routes).
 */
function mountWeb(app: Hono, root: string): void {
  const files = serveStatic({
    root,
    onFound: (path, c) => {
      const hashed = path.startsWith(join(root, 'assets/'));
      c.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  const shell = serveStatic({
    root,
    path: 'index.html',
    onFound: (_path, c) => { c.header('Cache-Control', 'no-cache'); },
  });

  app.get('*', (c, next) => (isApi(c.req.path) ? next() : files(c, next)));
  // A missing bundle must 404, not return HTML the browser would try to run.
  app.get('*', (c, next) =>
    isApi(c.req.path) || c.req.path.startsWith('/assets/') ? next() : shell(c, next));
}
