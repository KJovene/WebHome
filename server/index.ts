import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { EventStore } from './agents/store.js';
import { Hub } from './agents/hub.js';
import { createApp } from './app.js';
import { SessionStore } from './auth/sessions.js';
import { LoginLimiter } from './auth/rateLimit.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { every } from './jobs.js';
import { FeedPoller, NEWS_PER_CATEGORY } from './feeds/poller.js';
import { KumaPoller } from './kuma/metrics.js';
import { MediaStore } from './media/store.js';
import { createDenyList, fetcherWithDeny } from './media/safeFetch.js';
import { loadFeeds, loadLinks } from './siteConfig.js';
import { isDeepStrictEqual } from 'node:util';
import { defaultProviders } from './stream.js';
import { VpsSampler } from './vps/metrics.js';

const HOUR_MS = 3_600_000;
const EVENT_RETENTION_MS = 48 * HOUR_MS;
const VPS_INTERVAL_MS = 10_000;
const KUMA_INTERVAL_MS = 30_000;
const FEEDS_INTERVAL_MS = 15 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const config = loadConfig(process.env);
mkdirSync(config.dataDir, { recursive: true });
const feedConfigs = loadFeeds(); // fail fast on malformed config/*.json
const links = loadLinks();
const db = openDb(join(config.dataDir, 'webhome.db'));

// Created once and shared: the SSE route (later task) must subscribe to this same hub.
const hub = new Hub();
const events = new EventStore(db);
const sessions = new SessionStore(db);
const limiter = new LoginLimiter();

const sampler = new VpsSampler({ diskPath: config.dataDir });
const kuma = new KumaPoller(config.kumaUrl, config.kumaApiKey);
// Feed-supplied URLs (article pages, images) never reach the VPS's own hosts (PUBLIC_URL domain, FETCH_DENY).
const outbound = fetcherWithDeny(createDenyList(config.fetchDeny));
const feeds = new FeedPoller(db, feedConfigs, fetch, Date.now, outbound);
const media = new MediaStore(join(config.dataDir, 'media'), outbound);
// dist/server/index.js -> dist/web (Vite output). In dev, Vite serves the front on :5173.
const webRoot = config.production ? fileURLToPath(new URL('../web', import.meta.url)) : undefined;
const app = createApp({
  config, db, hub, events, sessions, limiter, webRoot, media,
  providers: {
    ...defaultProviders,
    vps: () => sampler.latest(),
    monitors: () => kuma.latest(),
    news: () => feeds.snapshot(NEWS_PER_CATEGORY),
    links: () => links,
  },
});

const purge = (): void => {
  events.purgeOlderThan(EVENT_RETENTION_MS);
  sessions.purgeExpired();
  limiter.sweep();
};

let vpsFailureLogged = false;
async function sampleVps(): Promise<void> {
  try {
    hub.publish({ type: 'vps', vps: await sampler.sample() });
  } catch (err) {
    // No /proc (e.g. running on macOS): stay quiet after the first notice, latest() remains null.
    if (!vpsFailureLogged) {
      vpsFailureLogged = true;
      console.error('VPS sampling unavailable:', err instanceof Error ? err.message : err);
    }
  }
}

async function pollKuma(): Promise<void> {
  const before = kuma.latest();
  const monitors = await kuma.poll();
  if (!isDeepStrictEqual(before, monitors)) hub.publish({ type: 'monitors', monitors });
}

/** Publishes the news once the feeds are read, then again once image discovery (up to ~75 s) is done. */
async function refreshFeeds(): Promise<void> {
  let last = feeds.snapshot(NEWS_PER_CATEGORY);
  const publishIfChanged = (): void => {
    const now = feeds.snapshot(NEWS_PER_CATEGORY);
    if (!isDeepStrictEqual(last, now)) hub.publish({ type: 'news', ...now });
    last = now;
  };
  await feeds.refreshSources();
  publishIfChanged();
  await feeds.discoverImages();
  publishIfChanged();
  await media.purge(); // keeps the 300 MB cap between the daily runs (never throws)
}

try { purge(); } catch (err) { console.error('[boot:purge]', err); }
void sampleVps();
void pollKuma();
void refreshFeeds().catch((err) => console.error('[boot:feeds]', err)); // non-blocking: the server listens before the first refresh ends
void media.purge(); // cached article images older than 7 days (never throws)
const jobs = [
  every(HOUR_MS, 'purge', purge), every(VPS_INTERVAL_MS, 'vps', sampleVps), every(KUMA_INTERVAL_MS, 'kuma', pollKuma),
  every(FEEDS_INTERVAL_MS, 'feeds', refreshFeeds), every(DAY_MS, 'media', () => media.purge()),
];

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`WebHome listening on :${info.port}`);
});
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} déjà utilisé par un autre programme : choisis-en un autre, ex. PORT=3002 npm run dev`);
  } else {
    console.error('[server]', err);
  }
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  for (const job of jobs) job.stop();
  server.close((err) => {
    if (err) console.error('[shutdown:server]', err);
    try { db.close(); } catch (e) { console.error('[shutdown:db]', e); }
    process.exit(0);
  });
  (server as { closeAllConnections?: () => void }).closeAllConnections?.(); // long-lived SSE streams would otherwise block close()
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
