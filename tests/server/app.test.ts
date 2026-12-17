import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';

let db: Database;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

const app = () => createApp({ config: loadConfig({ NODE_ENV: 'test' }), db });

describe('GET /api/health', () => {
  it('returns { ok: true }', async () => {
    const res = await app().request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('security headers', () => {
  const expected: Record<string, string> = {
    'content-security-policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'strict-transport-security': 'max-age=31536000',
  };

  it.each(['/api/health', '/nope'])('are set on %s', async (path) => {
    const res = await app().request(path);
    for (const [k, v] of Object.entries(expected)) expect(res.headers.get(k)).toBe(v);
  });
});

describe('openDb', () => {
  const tables = () =>
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((r) => r.name);

  it('creates the schema', () => {
    expect(tables()).toEqual(expect.arrayContaining(['sessions', 'events', 'feed_items', 'feed_meta']));
  });

  it('dedupes events on (session_id, event, tool_use_id) when tool_use_id is set', () => {
    const ins = db.prepare('INSERT INTO events (session_id, event, ts, payload, tool_use_id) VALUES (?,?,?,?,?)');
    ins.run('s', 'PostToolUse', 1, '{}', 't1');
    expect(() => ins.run('s', 'PostToolUse', 2, '{}', 't1')).toThrow(/UNIQUE/);
    ins.run('s', 'Stop', 1, '{}', null);
    ins.run('s', 'Stop', 2, '{}', null);
  });
});
