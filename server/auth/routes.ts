import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import type { AppDeps } from '../app.js';
import { verifyPassword } from './password.js';
import { LoginLimiter } from './rateLimit.js';
import { SessionStore, SLIDING_MS } from './sessions.js';

const COOKIE = 'wh_session';
const MAX_PASSWORD_LENGTH = 1024;

export interface Auth {
  routes: Hono;
  requireSession: MiddlewareHandler;
}

export function createAuth({ config, db }: AppDeps): Auth {
  const sessions = new SessionStore(db);
  const limiter = new LoginLimiter();

  const cookieOptions = (maxAgeS?: number) => ({
    path: '/',
    httpOnly: true,
    secure: config.production,
    sameSite: 'Lax' as const,
    ...(maxAgeS === undefined ? {} : { maxAge: maxAgeS }),
  });

  const sessionId = async (c: Context): Promise<string | null> => {
    const value = await getSignedCookie(c, config.sessionSecret, COOKIE);
    return typeof value === 'string' && value ? value : null;
  };

  const requireSession: MiddlewareHandler = async (c, next) => {
    const id = await sessionId(c);
    if (!id || !sessions.validate(id)) return c.json({ error: 'unauthorized' }, 401);
    if (!sessions.isShared(id)) {
      // Keep the browser cookie's lifetime sliding in step with the server-side expiry.
      await setSignedCookie(c, COOKIE, id, config.sessionSecret, cookieOptions(SLIDING_MS / 1000));
    }
    await next();
  };

  const routes = new Hono();

  routes.post('/login', async (c) => {
    const ip = c.req.header('x-real-ip') ?? 'unknown';
    const body: unknown = await c.req.json().catch(() => null);
    const { password, shared } = (body ?? {}) as { password?: unknown; shared?: unknown };
    const valid = typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH;

    // Always verify, even when blocked or malformed, so timing does not leak the limiter state.
    const ok = await verifyPassword(config.loginPasswordHash, valid ? password : '');
    if (limiter.blocked(ip)) return c.json({ error: 'too_many_attempts' }, 429);
    if (!valid || !ok) {
      limiter.fail(ip);
      return c.json({ error: 'invalid_credentials' }, 401);
    }

    limiter.reset(ip);
    const isShared = shared === true;
    const { id } = sessions.create(isShared);
    await setSignedCookie(
      c, COOKIE, id, config.sessionSecret,
      cookieOptions(isShared ? undefined : SLIDING_MS / 1000),
    );
    return c.body(null, 204);
  });

  routes.post('/logout', async (c) => {
    const id = await sessionId(c);
    if (id) sessions.revoke(id);
    deleteCookie(c, COOKIE, { path: '/', secure: config.production });
    return c.body(null, 204);
  });

  routes.post('/logout-all', requireSession, (c) => {
    sessions.revokeAll();
    deleteCookie(c, COOKIE, { path: '/', secure: config.production });
    return c.body(null, 204);
  });

  routes.get('/me', requireSession, (c) => c.json({ ok: true }));

  return { routes, requireSession };
}
