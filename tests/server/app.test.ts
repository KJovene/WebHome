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

describe('Cache-Control: no-store on the API', () => {
  it.each(['/api/health', '/api/me', '/api/state', '/api/nope'])('is set on %s (401/404 included)', async (path) => {
    const res = await app().request(path);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('is set on a successful /api/login, /api/me and /api/state', async () => {
    const { hashPassword } = await import('../../server/auth/password.js');
    const a = createApp({ config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: await hashPassword('pw') }, db });
    const res = await a.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw' }),
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    for (const path of ['/api/me', '/api/state']) {
      const r = await a.request(path, { headers: { cookie } });
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('is set on a failed login (401)', async () => {
    const res = await app().request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'x' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('unknown API paths', () => {
  it.each(['/api/nope', '/api', '/api/deep/er'])('%s answers JSON 404 { error: not_found }', async (path) => {
    const res = await app().request(path);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('a non-API unknown path keeps the plain-text 404 (no web root)', async () => {
    const res = await app().request('/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('404 Not Found');
  });
});

describe('openDb', () => {
  const tables = () =>
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((r) => r.name);

  it('creates the schema', () => {
    expect(tables()).toEqual(expect.arrayContaining(['sessions', 'events', 'feed_items', 'feed_meta']));
  });

  it('indexes events by (session_id, ts)', () => {
    const cols = (db.prepare("SELECT name FROM pragma_index_info('idx_events_session')").all() as { name: string }[])
      .map((r) => r.name);
    expect(cols).toEqual(['session_id', 'ts']);
  });

  it('dedupes events on (session_id, event, tool_use_id) when tool_use_id is set', () => {
    const ins = db.prepare('INSERT INTO events (session_id, event, ts, payload, tool_use_id) VALUES (?,?,?,?,?)');
    ins.run('s', 'PostToolUse', 1, '{}', 't1');
    expect(() => ins.run('s', 'PostToolUse', 2, '{}', 't1')).toThrow(/UNIQUE/);
    ins.run('s', 'Stop', 1, '{}', null);
    ins.run('s', 'Stop', 2, '{}', null);
  });
});
