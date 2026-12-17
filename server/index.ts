import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig(process.env);
mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, 'webhome.db'));
const app = createApp({ config, db });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`WebHome listening on :${info.port}`);
});
