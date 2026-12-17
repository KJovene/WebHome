import { describe, expect, it, vi } from 'vitest';
import { fetchState, logout } from './api';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('fetchState', () => {
  it('returns the dashboard state', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ now: 1 })));
    expect(await fetchState()).toEqual({ now: 1 });
  });

  it("returns 'unauthorized' on 401", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'unauthorized' }, 401)));
    expect(await fetchState()).toBe('unauthorized');
  });

  it('throws on other errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 502)));
    await expect(fetchState()).rejects.toThrow('502');
  });
});

describe('logout', () => {
  it.each([[false, '/api/logout'], [true, '/api/logout-all']])('everywhere=%s posts to %s', async (everywhere, url) => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await logout(everywhere);
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'POST' }));
  });

  it('treats 401 on logout-all as already logged out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    await expect(logout(true)).resolves.toBeUndefined();
  });

  it('throws when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(logout(false)).rejects.toThrow();
  });
});
