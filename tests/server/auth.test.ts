import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';
import { hashPassword, verifyPassword } from '../../server/auth/password.js';
import { SessionStore } from '../../server/auth/sessions.js';
import { LoginLimiter } from '../../server/auth/rateLimit.js';
import { Gate } from '../../server/auth/gate.js';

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
    expect(ids).toEqual([createHash('sha256').update(live.id).digest('hex')]);
  });
  it('rejects unknown ids', () => {
    expect(new SessionStore(db).validate('nope')).toBe(false);
  });
  it('stores only sha256(id): the raw id is never in the DB, and the hash is not a usable id', () => {
    const s = new SessionStore(db);
    const { id } = s.create(false);
    const rows = db.prepare('SELECT * FROM sessions').all() as Record<string, unknown>[];
    expect(JSON.stringify(rows)).not.toContain(id);
    const stored = rows[0]!.id as string;
    expect(stored).toBe(createHash('sha256').update(id).digest('hex'));
    expect(s.validate(stored)).toBe(false);
    expect(s.validate(id)).toBe(true);
  });
  it('a pre-hashing row (raw id as key) never matches and does not crash', () => {
    db.prepare('INSERT INTO sessions (id, expires_at, shared, created_at) VALUES (?, ?, 0, ?)')
      .run('old-raw-id', Date.now() + DAY, Date.now());
    const s = new SessionStore(db);
    expect(s.validate('old-raw-id')).toBe(false);
    expect(s.isShared('old-raw-id')).toBe(false);
    expect(() => s.revoke('old-raw-id')).not.toThrow();
  });
});

describe('hashed session ids over HTTP', () => {
  it('login then /api/me works, and the cookie value is not in the DB', async () => {
    const app = makeApp();
    const cookie = cookieOf(await login(app, PASSWORD));
    expect((await me(app, cookie)).status).toBe(200);
    const raw = decodeURIComponent(cookie.slice('wh_session='.length)).split('.')[0]!;
    expect(raw.length).toBeGreaterThan(20);
    const dump = JSON.stringify(db.prepare('SELECT * FROM sessions').all());
    expect(dump).not.toContain(raw);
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
  it('sweep drops IPs whose failures all left the window, keeps the others', () => {
    let now = 0;
    const l = new LoginLimiter(5, 15 * 60_000, () => now);
    l.fail('old-a');
    l.fail('old-b');
    now += 10 * 60_000;
    l.fail('recent');
    now += 5 * 60_000 + 1;
    expect(l.size).toBe(3);
    l.sweep();
    expect(l.size).toBe(1);
    l.fail('recent');
    expect(l.size).toBe(1);
  });
});

/** A verify whose calls stay pending until released, to observe ordering and concurrency. */
function controlledVerify() {
  const pending: ((ok: boolean) => void)[] = [];
  const fn = vi.fn((_hash: string, _pw: string) => new Promise<boolean>((resolve) => { pending.push(resolve); }));
  return { fn, pending };
}

describe('login: argon2 work is bounded', () => {
  const appWith = (verify: (h: string, p: string) => Promise<boolean>) =>
    createApp({ config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: hash }, db, verifyPassword: verify });

  it('a blocked IP gets 429 without any password verification', async () => {
    const verify = vi.fn(async (_h: string, pw: string) => pw === PASSWORD);
    const app = appWith(verify);
    for (let i = 0; i < 5; i++) expect((await login(app, 'wrong')).status).toBe(401);
    expect(verify).toHaveBeenCalledTimes(5);
    expect((await login(app, PASSWORD)).status).toBe(429);
    expect((await login(app, 'wrong')).status).toBe(429);
    expect(verify).toHaveBeenCalledTimes(5);
  });

  it('runs at most 2 verifies at once, queues 8, answers 503 busy beyond', async () => {
    const { fn, pending } = controlledVerify();
    const app = appWith(fn);
    // Distinct IPs: the limiter is not what is being tested here.
    const inFlight = Array.from({ length: 10 }, (_, i) => login(app, 'wrong', false, `10.0.0.${i}`));
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    const over = await login(app, 'wrong', false, '10.0.1.1');
    expect(over.status).toBe(503);
    expect(await over.json()).toEqual({ error: 'busy' });
    expect(fn).toHaveBeenCalledTimes(2);
    // Releasing runs the queued ones, never more than 2 at once.
    while (pending.length > 0) {
      expect(pending.length).toBeLessThanOrEqual(2);
      pending.shift()!(false);
      await new Promise((r) => setTimeout(r, 0));
    }
    const statuses = (await Promise.all(inFlight)).map((r) => r.status);
    expect(statuses).toEqual(Array(10).fill(401));
    expect(fn).toHaveBeenCalledTimes(10);
    // Capacity is back once the queue drained.
    const after = appWith(async () => true);
    expect((await login(after, PASSWORD)).status).toBe(204);
  });
});

describe('Gate', () => {
  it('frees its slot when the task throws', async () => {
    const g = new Gate(1, 0);
    await expect(g.run(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await g.run(async () => 1)).toEqual({ busy: false, value: 1 });
  });
});

describe('Origin check on login / logout / logout-all', () => {
  const PROD = { ...loadConfig({ NODE_ENV: 'test', PUBLIC_URL: 'https://hub.example.fr/' }), production: true };
  const prodApp = () => createApp({
    config: { ...PROD, allowedOrigins: ['https://hub.example.fr'], loginPasswordHash: hash }, db,
  });
  const post = (app: ReturnType<typeof makeApp>, path: string, headers: Record<string, string>, body?: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  it('production: accepts PUBLIC_URL\'s origin, rejects a foreign one with 403, allows a missing Origin', async () => {
    const app = prodApp();
    expect((await post(app, '/api/login', { origin: 'https://hub.example.fr' }, { password: PASSWORD })).status).toBe(204);
    const foreign = await post(app, '/api/login', { origin: 'https://evil.example' }, { password: PASSWORD });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: 'forbidden_origin' });
    expect(foreign.headers.get('set-cookie')).toBeNull();
    expect((await post(app, '/api/login', {}, { password: PASSWORD })).status).toBe(204);
    // The Vite dev origin is a dev-only allowance.
    expect((await post(app, '/api/login', { origin: 'http://localhost:5173' }, { password: PASSWORD })).status).toBe(403);
  });

  it('production: logout and logout-all refuse a foreign Origin and keep the session', async () => {
    const app = prodApp();
    const cookie = cookieOf(await post(app, '/api/login', {}, { password: PASSWORD }));
    for (const path of ['/api/logout', '/api/logout-all']) {
      expect((await post(app, path, { cookie, origin: 'https://evil.example' })).status).toBe(403);
    }
    expect((await me(app, cookie)).status).toBe(200);
    expect((await post(app, '/api/logout', { cookie, origin: 'https://hub.example.fr' })).status).toBe(204);
    expect((await me(app, cookie)).status).toBe(401);
  });

  it('a foreign Origin is refused before any password verification', async () => {
    const verify = vi.fn(async () => true);
    const app = createApp({ config: { ...PROD, loginPasswordHash: hash }, db, verifyPassword: verify });
    expect((await post(app, '/api/login', { origin: 'https://evil.example' }, { password: PASSWORD })).status).toBe(403);
    expect(verify).not.toHaveBeenCalled();
  });

  it('dev/test: accepts the server origin and the Vite dev server, still rejects others', async () => {
    const app = makeApp();
    for (const origin of ['http://localhost:3000', 'http://localhost:5173']) {
      expect((await post(app, '/api/login', { origin }, { password: PASSWORD })).status).toBe(204);
    }
    expect((await post(app, '/api/login', { origin: 'http://localhost:9999' }, { password: PASSWORD })).status).toBe(403);
  });
});
