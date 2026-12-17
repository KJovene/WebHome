import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { FeedConfig } from './feeds/poller.js';
import type { LinkGroup } from '../shared/types.js';

const httpUrl = z.url().refine((u) => /^https?:\/\//.test(u), 'must be http(s)');

const feedsSchema = z.array(z.object({
  category: z.enum(['badminton', 'devweb', 'cyber']),
  source: z.string().min(1),
  url: httpUrl,
}));

const linksSchema = z.array(z.object({
  title: z.string().min(1),
  links: z.array(z.object({
    label: z.string().min(1),
    url: httpUrl,
    vpn: z.boolean().optional(),
    monitor: z.string().min(1).optional(),
  })),
}));

/** `config/` sits next to `server/` in dev (tsx) and two levels up from `dist/server/` once compiled. */
function configDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const rel of ['..', join('..', '..')]) {
    const dir = join(here, rel, 'config');
    try { readFileSync(join(dir, 'feeds.json')); return dir; } catch { /* try next */ }
  }
  throw new Error('config/feeds.json not found');
}

function load<T>(dir: string, file: string, schema: z.ZodType<T>): T {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (err) {
    throw new Error(`config/${file}: ${err instanceof Error ? err.message : err}`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error(`config/${file} is invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export function loadFeeds(dir = configDir()): FeedConfig[] {
  return load(dir, 'feeds.json', feedsSchema);
}

export function loadLinks(dir = configDir()): LinkGroup[] {
  return load(dir, 'links.json', linksSchema);
}
