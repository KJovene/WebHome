import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';
import { hashPassword, verifyPassword } from '../../server/auth/password.js';
import { SessionStore } from '../../server/auth/sessions.js';
import { LoginLimiter } from '../../server/auth/rateLimit.js';

const PASSWORD = 'correct horse battery staple';
const DAY = 86_400_000;
let hash: string;
let db: Database;

beforeAll(async () => { hash = await hashPassword(PASSWORD); });
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

const makeApp = (env: Record<string, string> = {}) =>
  createApp({ config: { ...loadConfig({ NODE_ENV: 'test', ...env }), loginPasswordHash: hash }, db });

const login = (app: ReturnType<typeof makeApp>, password: string, shared = false, ip = '1.1.1.1') =>
  app.request('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify({ password, shared }),
  });

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;
const me = (app: ReturnType<typeof makeApp>, cookie?: string) =>
  app.request('/api/me', { headers: cookie ? { cookie } : {} });

describe('password', () => {
  it('verifies a correct password and rejects others', async () => {
    expect(await verifyPassword(hash, PASSWORD)).toBe(true);
    expect(await verifyPassword(hash, 'nope')).toBe(false);
  });
  it('returns false for empty or malformed hashes', async () => {
    expect(await verifyPassword('', PASSWORD)).toBe(false);
    expect(await verifyPassword('garbage', PASSWORD)).toBe(false);
  });
});

describe('POST /api/login', () => {
  it('rejects a wrong password with 401', async () => {
    expect((await login(makeApp(), 'wrong')).status).toBe(401);
  });

  it('rejects everything when no hash is configured', async () => {
    const app = createApp({ config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: '' }, db });
    expect((await login(app, '')).status).toBe(401);
    expect((await login(app, PASSWORD)).status).toBe(401);
  });

  it('rejects malformed bodies with 400/401, never 500', async () => {
    const app = makeApp();
    const res = await app.request('/api/login', { method: 'POST', body: 'not json' });
    expect([400, 401]).toContain(res.status);
  });

  it('sets a 30-day HttpOnly Lax cookie on success', async () => {
    const res = await login(makeApp(), PASSWORD);
    expect(res.status).toBe(204);
    const sc = res.headers.get('set-cookie')!;
    expect(sc).toContain('wh_session=');
    expect(sc).toContain('HttpOnly');
    expect(sc).toContain('SameSite=Lax');
    expect(sc).toContain('Max-Age=2592000');
    expect(sc).not.toContain('Secure'); // NODE_ENV=test
  });

  it('sets Secure in production', async () => {
    const app = createApp({
      config: {
        ...loadConfig({ NODE_ENV: 'test' }), production: true, loginPasswordHash: hash,
      },
      db,
    });
    expect((await login(app, PASSWORD)).headers.get('set-cookie')).toContain('Secure');
  });

  it('shared computer: session cookie without Max-Age, 12 h server-side', async () => {
    const before = Date.now();
    const res = await login(makeApp(), PASSWORD, true);
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).not.toContain('Max-Age');
    const row = db.prepare('SELECT expires_at, shared FROM sessions').get() as { expires_at: number; shared: number };
    expect(row.shared).toBe(1);
    expect(row.expires_at).toBeGreaterThanOrEqual(before + 12 * 3_600_000);
    expect(row.expires_at).toBeLessThanOrEqual(Date.now() + 12 * 3_600_000);
  });

  it('blocks the 6th attempt from the same IP with 429 even with the right password', async () => {
    const app = makeApp();
    for (let i = 0; i < 5; i++) expect((await login(app, 'wrong')).status).toBe(401);
    expect((await login(app, PASSWORD)).status).toBe(429);
    expect((await login(app, PASSWORD, false, '2.2.2.2')).status).toBe(204);
  });

  it('resets the failure count after a success', async () => {
    const app = makeApp();
    for (let i = 0; i < 4; i++) await login(app, 'wrong');
    expect((await login(app, PASSWORD)).status).toBe(204);
    for (let i = 0; i < 4; i++) expect((await login(app, 'wrong')).status).toBe(401);
  });
});

describe('requireSession', () => {
  it('401 JSON without cookie', async () => {
    const res = await me(makeApp());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });
  it('401 with a forged or unsigned cookie', async () => {
    const app = makeApp();
    expect((await me(app, 'wh_session=abc')).status).toBe(401);
    const cookie = cookieOf(await login(app, PASSWORD));
    expect((await me(app, cookie + 'x')).status).toBe(401);
  });
  it('200 with a valid cookie', async () => {
    const app = makeApp();
    const res = await me(app, cookieOf(await login(app, PASSWORD)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
  it('/api/health stays public', async () => {
    expect((await makeApp().request('/api/health')).status).toBe(200);
  });
});

describe('logout', () => {
  it('logout revokes the current session', async () => {
    const app = makeApp();
    const cookie = cookieOf(await login(app, PASSWORD));
    const res = await app.request('/api/logout', { method: 'POST', headers: { cookie } });
    expect(res.status).toBe(204);
    expect((await me(app, cookie)).status).toBe(401);
  });
  it('logout-all invalidates every session', async () => {
    const app = makeApp();
    const a = cookieOf(await login(app, PASSWORD));
    const b = cookieOf(await login(app, PASSWORD));
    const res = await app.request('/api/logout-all', { method: 'POST', headers: { cookie: a } });
    expect(res.status).toBe(204);
    expect((await me(app, a)).status).toBe(401);
    expect((await me(app, b)).status).toBe(401);
  });
  it('logout-all requires a session', async () => {
    expect((await makeApp().request('/api/logout-all', { method: 'POST' })).status).toBe(401);
  });
});

describe('SessionStore', () => {
  it('expires after 30 days without visit', () => {
    let now = 1_000_000;
    const s = new SessionStore(db, () => now);
    const { id } = s.create(false);
    now += 30 * DAY + 1;
    expect(s.validate(id)).toBe(false);
  });
  it('slides: visited on day 29, still valid on day 58', () => {
    let now = 1_000_000;
    const s = new SessionStore(db, () => now);
    const { id } = s.create(false);
    now += 29 * DAY;
    expect(s.validate(id)).toBe(true);
    now += 29 * DAY;
    expect(s.validate(id)).toBe(true);
  });
  it('shared sessions never slide and die at 12 h', () => {
    let now = 1_000_000;
    const s = new SessionStore(db, () => now);
    const { id } = s.create(true);
    now += 11 * 3_600_000;
    expect(s.validate(id)).toBe(true);
    now += 2 * 3_600_000;
    expect(s.validate(id)).toBe(false);
  });
  it('purgeExpired removes expired rows only', () => {
    let now = 1_000_000;
    const s = new SessionStore(db, () => now);
    s.create(true);
    now += 13 * 3_600_000;
    const live = s.create(false);
    s.purgeExpired();
    const ids = (db.prepare('SELECT id FROM sessions').all() as { id: string }[]).map((r) => r.id);
    expect(ids).toEqual([live.id]);
  });
  it('rejects unknown ids', () => {
    expect(new SessionStore(db).validate('nope')).toBe(false);
  });
});

describe('LoginLimiter', () => {
  it('blocks after max failures and unblocks after the window', () => {
    let now = 0;
    const l = new LoginLimiter(5, 15 * 60_000, () => now);
    for (let i = 0; i < 5; i++) l.fail('ip');
    expect(l.blocked('ip')).toBe(true);
    now += 15 * 60_000 + 1;
    expect(l.blocked('ip')).toBe(false);
  });
  it('reset clears failures', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 5; i++) l.fail('ip');
    l.reset('ip');
    expect(l.blocked('ip')).toBe(false);
  });
});
