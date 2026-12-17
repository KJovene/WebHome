import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { EventStore } from './agents/store.js';
import { Hub } from './agents/hub.js';
import { createApp } from './app.js';
import { SessionStore } from './auth/sessions.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const HOUR_MS = 3_600_000;
const EVENT_RETENTION_MS = 48 * HOUR_MS;

const config = loadConfig(process.env);
mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, 'webhome.db'));

// Created once and shared: the SSE route (later task) must subscribe to this same hub.
const hub = new Hub();
const events = new EventStore(db);
const sessions = new SessionStore(db);
const app = createApp({ config, db, hub, events, sessions });

setInterval(() => {
  events.purgeOlderThan(EVENT_RETENTION_MS);
  sessions.purgeExpired();
}, HOUR_MS).unref();

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`WebHome listening on :${info.port}`);
});
