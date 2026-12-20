import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_CONCURRENT_FETCHES, SafeFetchError, createDenyList, fetcherWithDeny, isPublicAddress, safeFetch, type SafeFetchOptions } from '../../server/media/safeFetch.js';

/** Local test server on 127.0.0.1: records every request it receives. */
let server: http.Server;
let port: number;
const received: http.IncomingMessage[] = [];
const routes = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void>();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    received.push(req);
    const route = routes.get(req.url ?? '');
    if (route) return route(req, res);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
afterEach(() => { received.length = 0; routes.clear(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const noLookup = vi.fn(async (host: string): Promise<string[]> => { throw new Error(`unexpected lookup ${host}`); });
const base: SafeFetchOptions = { maxBytes: 1_000_000, timeoutMs: 2_000, accept: 'text/html', lookup: noLookup };

/**
 * TEST ONLY: lets requests reach the local server (127.0.0.1, any port) while every other
 * address keeps the production check. Production code never passes a policy.
 */
const testPolicy = { allowAddress: (ip: string) => ip === '127.0.0.1' || isPublicAddress(ip), allowPort: () => true };

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(SafeFetchError);
    return (err as SafeFetchError).code;
  }
  throw new Error('expected a SafeFetchError');
}

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.254', '127.0.0.1', '127.8.9.10',
    '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.168.1.1', '198.18.0.1', '198.19.255.255',
    '224.0.0.1', '239.1.1.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'ff02::1', 'fe80::1%eth0',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::ffff:192.168.0.1', '::ffff:0:0',
    '::127.0.0.1', '::7f00:1', '::10.0.0.1', '0:0:0:0:0:ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::1',
    'not-an-ip', '', '127.1', '2130706433',
    // IPv4-translated, local-use NAT64, site-local, Teredo: never fetched.
    '::ffff:0:8.8.8.8', '::ffff:0:808:808', '64:ff9b:1::808:808', 'fec0::1', 'feff::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001::1',
  ])('%s is not public', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['8.8.8.8', '93.184.216.34', '1.1.1.1', '100.128.0.1', '172.32.0.1', '192.169.0.1', '2606:4700:4700::1111', '2a00:1450:4007::64', '::ffff:8.8.8.8', '2001:4860:4860::8888', '64:ff9b::808:808'])(
    '%s is public', (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );
});

describe('safeFetch refuses before any connection (default address check)', () => {
  // Ports are relaxed so the URL points at the live local server: it must still receive nothing.
  const relaxedPortOnly = { allowAddress: isPublicAddress, allowPort: () => true };
  const cases: [string, (p: number) => string, string[] | null][] = [
    ['127.0.0.1', (p) => `http://127.0.0.1:${p}/`, null],
    ['127.0.0.1 on port 80', () => 'http://127.0.0.1/', null],
    ['10.x', () => 'http://10.0.0.1/', null],
    ['metadata 169.254.169.254', () => 'http://169.254.169.254/latest/meta-data/', null],
    ['[::ffff:127.0.0.1]', (p) => `http://[::ffff:127.0.0.1]:${p}/`, null],
    ['[::1]', (p) => `http://[::1]:${p}/`, null],
    ['decimal host 2130706433', (p) => `http://2130706433:${p}/`, null],
    ['hex host 0x7f.1', (p) => `http://0x7f.1:${p}/`, null],
    ['octal host 0177.0.0.1', (p) => `http://0177.0.0.1:${p}/`, null],
    ['hostname resolving to 127.0.0.1', (p) => `http://localhost:${p}/`, ['127.0.0.1']],
    ['hostname resolving to 10.x', (p) => `http://intranet.example:${p}/`, ['10.1.2.3']],
    ['hostname with one private address among public ones', (p) => `http://mixed.example:${p}/`, ['93.184.216.34', '192.168.1.10']],
    ['hostname resolving to a mapped loopback', (p) => `http://mapped.example:${p}/`, ['::ffff:127.0.0.1']],
  ];

  it.each(cases)('%s', async (_name, url, resolved) => {
    const httpSpy = vi.spyOn(http, 'request');
    const httpsSpy = vi.spyOn(https, 'request');
    const lookup = vi.fn(async () => resolved ?? []);
    const code = await codeOf(safeFetch(url(port), { ...base, lookup, policy: relaxedPortOnly }));
    expect(code).toBe('private');
    expect(received).toHaveLength(0);
    expect(httpSpy).not.toHaveBeenCalled();
    expect(httpsSpy).not.toHaveBeenCalled();
    // IP literals are vetted as such, never sent to DNS.
    if (resolved === null) expect(lookup).not.toHaveBeenCalled();
  });

  it('with the default policy too (no options relaxed)', async () => {
    const httpSpy = vi.spyOn(http, 'request');
    for (const url of ['http://127.0.0.1/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::ffff:127.0.0.1]/', 'http://2130706433/', 'http://0x7f.1/']) {
      expect(await codeOf(safeFetch(url, base))).toBe('private');
    }
    const lookup = vi.fn(async () => ['127.0.0.1']);
    expect(await codeOf(safeFetch('https://evil.example/', { ...base, lookup }))).toBe('private');
    expect(httpSpy).not.toHaveBeenCalled();
  });

  it.each(['ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'not a url', 'gopher://example.com/'])(
    'refuses scheme %s', async (url) => {
      expect(await codeOf(safeFetch(url, base))).toBe('scheme');
      expect(noLookup).not.toHaveBeenCalled();
    },
  );

  it.each(['http://example.com:8080/', 'https://example.com:22/', 'http://example.com:6379/', 'https://example.com:8443/'])(
    'refuses port in %s (default policy)', async (url) => {
      const lookup = vi.fn(async () => ['93.184.216.34']);
      expect(await codeOf(safeFetch(url, { ...base, lookup }))).toBe('port');
      expect(lookup).not.toHaveBeenCalled();
    },
  );

  it('accepts the default ports (the address check then decides)', async () => {
    const lookup = vi.fn(async () => ['10.0.0.1']);
    expect(await codeOf(safeFetch('http://example.com:80/', { ...base, lookup }))).toBe('private');
    expect(await codeOf(safeFetch('https://example.com:443/', { ...base, lookup }))).toBe('private');
    expect(await codeOf(safeFetch('http://example.com:443/', { ...base, lookup }))).toBe('private');
    expect(await codeOf(safeFetch('https://example.com:80/', { ...base, lookup }))).toBe('private');
  });

  it('a hostname that resolves to nothing is refused', async () => {
    expect(await codeOf(safeFetch('http://empty.example/', { ...base, lookup: async () => [] }))).toBe('http');
  });
});

describe('safeFetch end to end (local server allowed by a test-only policy)', () => {
  const lookupLocal = vi.fn(async (_host: string) => ['127.0.0.1']);
  const opts = (over: Partial<SafeFetchOptions> = {}): SafeFetchOptions => ({ ...base, lookup: lookupLocal, policy: testPolicy, ...over });

  it('fetches a body, keeps the Host header, resolves once per hop, sends no cookie', async () => {
    lookupLocal.mockClear();
    routes.set('/page', (_req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-extra': 'a' }).end('<html>ok</html>'); });
    const r = await safeFetch(`http://news.test:${port}/page`, opts());
    expect(r.status).toBe(200);
    expect(r.body.toString()).toBe('<html>ok</html>');
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r.headers['x-extra']).toBe('a');
    expect(r.finalUrl).toBe(`http://news.test:${port}/page`);
    expect(lookupLocal).toHaveBeenCalledTimes(1);
    expect(lookupLocal).toHaveBeenCalledWith('news.test');
    const req = received[0]!;
    expect(req.headers.host).toBe(`news.test:${port}`);
    expect(req.headers.accept).toBe('text/html');
    expect(req.headers['accept-encoding']).toBe('identity');
    expect(req.headers.cookie).toBeUndefined();
    expect(req.headers.authorization).toBeUndefined();
  });

  it('follows up to 3 redirects, re-resolving each hop, and reports the final URL', async () => {
    lookupLocal.mockClear();
    routes.set('/r1', (_q, res) => { res.writeHead(301, { location: '/r2' }).end(); });
    routes.set('/r2', (_q, res) => { res.writeHead(302, { location: `http://other.test:${port}/r3` }).end(); });
    routes.set('/r3', (_q, res) => { res.writeHead(307, { location: 'final' }).end(); });
    routes.set('/final', (_q, res) => { res.writeHead(200, { 'content-type': 'text/plain' }).end('done'); });
    const r = await safeFetch(`http://news.test:${port}/r1`, opts());
    expect(r.body.toString()).toBe('done');
    expect(r.finalUrl).toBe(`http://other.test:${port}/final`);
    expect(received.map((q) => q.headers.host)).toEqual([`news.test:${port}`, `news.test:${port}`, `other.test:${port}`, `other.test:${port}`]);
    expect(lookupLocal.mock.calls.map((c) => c[0])).toEqual(['news.test', 'news.test', 'other.test', 'other.test']);
  });

  it('refuses a 4th redirect', async () => {
    for (let i = 1; i <= 4; i++) routes.set(`/l${i}`, (_q, res) => { res.writeHead(308, { location: `/l${i + 1}` }).end(); });
    routes.set('/l5', (_q, res) => { res.writeHead(200).end('never'); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/l1`, opts()))).toBe('redirects');
    expect(received.map((q) => q.url)).toEqual(['/l1', '/l2', '/l3', '/l4']);
  });

  it.each([
    ['the metadata address', 'http://169.254.169.254/latest/meta-data/', 'private'],
    ['a mapped loopback literal', 'http://[::ffff:7f00:1]/', 'private'],
    // (The test policy lets 127.0.0.1 through, so these numeric hosts target other private ranges.)
    ['a decimal 10.0.0.1', 'http://167772161/', 'private'],
    ['a hex metadata address', 'http://0xa9fea9fe/', 'private'],
    ['a hostname resolving to 10.x', 'http://internal.test/', 'private'],
    ['a non-default port on a public host', 'http://public.test:8080/', 'port'],
    ['a file: URL', 'file:///etc/passwd', 'scheme'],
  ])('refuses a public host redirecting to %s', async (_n, location, code) => {
    routes.set('/go', (_q, res) => { res.writeHead(302, { location }).end(); });
    const lookup = vi.fn(async (host: string) => (host === 'news.test' ? ['127.0.0.1'] : host === 'internal.test' ? ['10.0.0.7'] : ['93.184.216.34']));
    // Besides the production rules, this policy only lets through 127.0.0.1 and the local server's port.
    const policy = { allowAddress: testPolicy.allowAddress, allowPort: (p: string) => p === '' || p === String(port) };
    expect(await codeOf(safeFetch(`http://news.test:${port}/go`, opts({ lookup, policy })))).toBe(code);
    expect(received).toHaveLength(1);
  });

  it('refuses a 2-hop chain whose second hop is private', async () => {
    routes.set('/h1', (_q, res) => { res.writeHead(302, { location: '/h2' }).end(); });
    routes.set('/h2', (_q, res) => { res.writeHead(301, { location: 'http://10.0.0.5/' }).end(); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/h1`, opts()))).toBe('private');
    expect(received.map((q) => q.url)).toEqual(['/h1', '/h2']);
  });

  it('refuses a redirect to a denied host (the VPS own services)', async () => {
    routes.set('/vps', (_q, res) => { res.writeHead(302, { location: 'https://coolify.kevinjovene.fr/api/v1/servers' }).end(); });
    const lookup = vi.fn(async (host: string) => (host === 'news.test' ? ['127.0.0.1'] : ['93.184.216.34']));
    const deny = createDenyList(['*.kevinjovene.fr']);
    expect(await codeOf(safeFetch(`http://news.test:${port}/vps`, opts({ lookup, deny })))).toBe('denied');
    expect(received).toHaveLength(1);
    expect(lookup.mock.calls.map((c) => c[0])).toEqual(['news.test']);
  });

  it(`never runs more than ${MAX_CONCURRENT_FETCHES} fetches at once`, async () => {
    expect(MAX_CONCURRENT_FETCHES).toBe(4);
    const held: http.ServerResponse[] = [];
    let active = 0;
    let peak = 0;
    routes.set('/hold', (_q, res) => {
      active++;
      peak = Math.max(peak, active);
      res.on('close', () => { active--; });
      held.push(res);
    });
    const all = Promise.all(Array.from({ length: 7 }, () => safeFetch(`http://news.test:${port}/hold`, opts())));
    await vi.waitFor(() => expect(received).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toHaveLength(4);
    const ender = setInterval(() => { for (const r of held.splice(0)) r.end('ok'); }, 10);
    try {
      const results = await all;
      expect(results.map((r) => r.body.toString())).toEqual(Array(7).fill('ok'));
    } finally {
      clearInterval(ender);
    }
    expect(received).toHaveLength(7);
    expect(peak).toBe(4);
  });

  it('a slot freed by a failure is reused (refusals never hold one)', async () => {
    for (let i = 0; i < 10; i++) await codeOf(safeFetch('http://10.0.0.1/', base));
    routes.set('/page', (_q, res) => { res.writeHead(200).end('ok'); });
    expect((await safeFetch(`http://news.test:${port}/page`, opts())).body.toString()).toBe('ok');
  });

  it('the test policy is ignored outside NODE_ENV=test', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    routes.set('/page', (_q, res) => { res.writeHead(200).end('ok'); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/page`, opts()))).toBe('port');
    const everything = { allowAddress: () => true, allowPort: () => true };
    expect(await codeOf(safeFetch('http://127.0.0.1/', opts({ policy: everything })))).toBe('private');
    expect(received).toHaveLength(0);
  });

  it('refuses a redirect without Location', async () => {
    routes.set('/noloc', (_q, res) => { res.writeHead(302).end(); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/noloc`, opts()))).toBe('http');
  });

  it('refuses a non-2xx answer', async () => {
    routes.set('/err', (_q, res) => { res.writeHead(500).end('oops'); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/err`, opts()))).toBe('http');
    expect(await codeOf(safeFetch(`http://news.test:${port}/missing`, opts()))).toBe('http');
  });

  it('refuses a compressed answer (no decompression bomb)', async () => {
    routes.set('/gz', (_q, res) => { res.writeHead(200, { 'content-encoding': 'gzip' }).end(Buffer.alloc(10)); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/gz`, opts()))).toBe('http');
  });

  it('rejects early on a Content-Length over the cap', async () => {
    routes.set('/big', (_q, res) => { res.writeHead(200, { 'content-length': '50000000' }); res.write(Buffer.alloc(1000)); });
    expect(await codeOf(safeFetch(`http://news.test:${port}/big`, opts({ maxBytes: 1000 })))).toBe('too_large');
  });

  it('aborts a chunked body as soon as it exceeds the cap (50 MB stream)', async () => {
    let sent = 0;
    let closed = false;
    routes.set('/stream', (_q, res) => {
      res.writeHead(200, { 'content-type': 'image/png' });
      const chunk = Buffer.alloc(64 * 1024);
      const pump = () => {
        while (sent < 50_000_000 && !res.destroyed) {
          sent += chunk.length;
          if (!res.write(chunk)) return void res.once('drain', pump);
        }
        res.end();
      };
      res.on('close', () => { closed = true; });
      pump();
    });
    expect(await codeOf(safeFetch(`http://news.test:${port}/stream`, opts({ maxBytes: 3 * 1024 * 1024 })))).toBe('too_large');
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(sent).toBeLessThan(20_000_000);
  });

  it('times out on a slow drip even though bytes keep coming', async () => {
    routes.set('/drip', (_q, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      const t = setInterval(() => res.write('x'), 20);
      res.on('close', () => clearInterval(t));
    });
    const started = Date.now();
    expect(await codeOf(safeFetch(`http://news.test:${port}/drip`, opts({ timeoutMs: 300 })))).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('times out when DNS hangs', async () => {
    const lookup = () => new Promise<string[]>(() => {});
    expect(await codeOf(safeFetch('http://hang.test/', opts({ lookup, timeoutMs: 200 })))).toBe('timeout');
  });

  it('times out when the server never answers', async () => {
    routes.set('/silent', () => {});
    expect(await codeOf(safeFetch(`http://news.test:${port}/silent`, opts({ timeoutMs: 200 })))).toBe('timeout');
  });
});

describe('safeFetch connects only to the vetted address', () => {
  it('https: passes servername, the Host header and a lookup that returns only the vetted address', async () => {
    let captured: https.RequestOptions | undefined;
    vi.spyOn(https, 'request').mockImplementation(((o: https.RequestOptions) => {
      captured = o;
      throw new Error('stop here');
    }) as never);
    const lookup = vi.fn(async () => ['93.184.216.34']);
    expect(await codeOf(safeFetch('https://secure.example/a?b=1', { ...base, lookup }))).toBe('http');
    expect(captured!.servername).toBe('secure.example');
    expect((captured!.headers as Record<string, string>).Host).toBe('secure.example');
    expect(captured!.path).toBe('/a?b=1');
    const fn = captured!.lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void;
    const single = vi.fn();
    fn('attacker-rebind.example', {}, single);
    expect(single).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    const all = vi.fn();
    fn('attacker-rebind.example', { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]);
  });
});

describe('deny list (the VPS own hosts and addresses)', () => {
  const deny = createDenyList(['*.kevinjovene.fr', 'evil.example', '51.91.206.163', '2001:41d0:304:300::3a66']);

  it.each([
    'https://coolify.kevinjovene.fr/', 'https://n8n.kevinjovene.fr/webhook/x', 'http://status.kevinjovene.fr/', 'https://kevinjovene.fr/',
    'https://COOLIFY.KevinJovene.fr./', 'https://a.b.kevinjovene.fr/', 'http://evil.example/',
  ])('refuses %s before DNS', async (url) => {
    const lookup = vi.fn(async () => ['93.184.216.34']);
    const httpSpy = vi.spyOn(http, 'request');
    const httpsSpy = vi.spyOn(https, 'request');
    expect(await codeOf(safeFetch(url, { ...base, lookup, deny }))).toBe('denied');
    expect(lookup).not.toHaveBeenCalled();
    expect(httpSpy).not.toHaveBeenCalled();
    expect(httpsSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['an IPv4 literal', 'http://51.91.206.163/', null],
    ['an IPv6 literal, other spelling', 'http://[2001:41d0:304:300:0:0:0:3a66]/', null],
    ['a mapped IPv4 literal', 'http://[::ffff:51.91.206.163]/', null],
    ['a hostname resolving to the VPS IPv4', 'https://innocent.example/', ['51.91.206.163']],
    ['a hostname with the VPS IPv6 among others', 'https://innocent.example/', ['93.184.216.34', '2001:41d0:304:300::3a66']],
  ])('refuses %s', async (_n, url, resolved) => {
    const httpsSpy = vi.spyOn(https, 'request');
    const httpSpy = vi.spyOn(http, 'request');
    expect(await codeOf(safeFetch(url, { ...base, lookup: async () => resolved ?? [], deny }))).toBe('denied');
    expect(httpSpy).not.toHaveBeenCalled();
    expect(httpsSpy).not.toHaveBeenCalled();
  });

  it.each(['https://notkevinjovene.fr/', 'https://kevinjovene.fr.evil.example/', 'http://sub.evil.example/'])('does not over-match %s', async (url) => {
    // Not denied: the request goes on (and is stopped here by a private resolution instead).
    expect(await codeOf(safeFetch(url, { ...base, lookup: async () => ['10.0.0.1'], deny }))).toBe('private');
  });

  it('fetcherWithDeny applies the list to every call', async () => {
    const fetcher = fetcherWithDeny(deny);
    expect(await codeOf(fetcher('https://coolify.kevinjovene.fr/', base))).toBe('denied');
  });

  it.each(['http://x', '*.', '*', 'a b', 'foo/bar', ''])('createDenyList rejects the malformed entry %j', (entry) => {
    expect(() => createDenyList([entry])).toThrow(/FETCH_DENY/);
  });
});
