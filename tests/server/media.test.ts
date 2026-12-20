import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb, type Db } from '../../server/db.js';
import { FeedPoller, type FeedConfig } from '../../server/feeds/poller.js';
import { extractOgImage } from '../../server/media/ogImage.js';
import { SafeFetchError, isPublicAddress, safeFetch, type SafeFetchOptions, type SafeFetchResponse } from '../../server/media/safeFetch.js';
import { MEDIA_MAX_TOTAL_BYTES, MediaStore } from '../../server/media/store.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR-png-body')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg-body')]);
const GIF = Buffer.from('GIF89a-gif-body');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 webp-body')]);
const AVIF = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif'), Buffer.from('avif-body')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');

const ok = (contentType: string, body: Buffer, url = 'https://img.example/a'): SafeFetchResponse =>
  ({ status: 200, headers: { 'content-type': contentType }, body, finalUrl: url });

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'webhome-media-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
const ID = 'a'.repeat(40);

describe('MediaStore', () => {
  describe('tiny images (tracking pixels) are refused, from the header alone', () => {
    const be32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    const le16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
    const png = (w: number, h: number) => Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), be32(13), Buffer.from('IHDR'), be32(w), be32(h), Buffer.from([8, 6, 0, 0, 0]), Buffer.alloc(8),
    ]);
    const gif = (w: number, h: number) => Buffer.concat([Buffer.from('GIF89a'), le16(w), le16(h), Buffer.alloc(8)]);
    const riff = (chunk: Buffer) => Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x40, 0, 0, 0]), Buffer.from('WEBP'), chunk]);
    const vp8x = (w: number, h: number) => riff(Buffer.concat([
      Buffer.from('VP8X'), Buffer.from([10, 0, 0, 0]), Buffer.alloc(4), Buffer.from([(w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255,
        (h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255]), Buffer.alloc(4)]));
    const vp8l = (w: number, h: number) => {
      const bits = Buffer.alloc(4);
      bits.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0);
      return riff(Buffer.concat([Buffer.from('VP8L'), Buffer.from([5, 0, 0, 0]), Buffer.from([0x2f]), bits, Buffer.alloc(4)]));
    };
    const vp8 = (w: number, h: number) => riff(Buffer.concat([
      Buffer.from('VP8 '), Buffer.from([10, 0, 0, 0]), Buffer.from([0x10, 0, 0]), Buffer.from([0x9d, 0x01, 0x2a]), le16(w), le16(h), Buffer.alloc(4)]));
    const jpeg = (w: number, h: number) => {
      const be16 = (n: number) => Buffer.from([n >> 8, n & 255]);
      return Buffer.concat([
        Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xe0]), be16(16), Buffer.alloc(14),   // APP0
        Buffer.from([0xff, 0xdb]), be16(4), Buffer.alloc(2),                                // DQT
        Buffer.from([0xff, 0xc2]), be16(11), Buffer.from([8]), be16(h), be16(w), Buffer.from([1, 1, 0x11, 0]), // SOF2 (progressive)
        Buffer.from([0xff, 0xda]), Buffer.alloc(6),
      ]);
    };
    const cases: [string, string, (w: number, h: number) => Buffer][] = [
      ['PNG', 'image/png', png], ['GIF', 'image/gif', gif], ['WEBP VP8X', 'image/webp', vp8x], ['WEBP VP8L', 'image/webp', vp8l],
      ['WEBP VP8', 'image/webp', vp8], ['JPEG', 'image/jpeg', jpeg],
    ];

    it.each(cases)('%s: 1×1 and 31×200 refused, 32×32 and 640×360 kept', async (_n, type, make) => {
      const get = async (w: number, h: number) => new MediaStore(mkdtempSync(join(dir, 'c-')), vi.fn(async () => ok(type, make(w, h)))).get(ID, 'https://img.example/a');
      expect(await get(1, 1)).toBeNull();
      expect(await get(31, 200)).toBeNull();
      expect(await get(200, 31)).toBeNull();
      expect(await get(32, 32)).not.toBeNull();
      expect(await get(640, 360)).not.toBeNull();
    });

    it('does not check what it cannot read (AVIF, truncated headers) and bounds the JPEG scan', async () => {
      expect(await new MediaStore(join(dir, 'a'), vi.fn(async () => ok('image/avif', AVIF))).get(ID, 'https://img.example/a')).not.toBeNull();
      // 200 empty APPn segments of 4 bytes: no SOF within the bound → not rejected, not an endless loop.
      const segs = Buffer.concat(Array.from({ length: 200 }, () => Buffer.from([0xff, 0xe1, 0, 4, 0, 0])));
      const body = Buffer.concat([Buffer.from([0xff, 0xd8]), segs]);
      expect(await new MediaStore(join(dir, 'b'), vi.fn(async () => ok('image/jpeg', body))).get(ID, 'https://img.example/a')).not.toBeNull();
    });
  });

  it.each(['image/jpg', 'image/pjpeg'])('accepts %s when the bytes are a JPEG, and serves it as image/jpeg', async (type) => {
    const store = new MediaStore(dir, vi.fn(async () => ok(type, JPEG)));
    expect(await store.get(ID, 'https://img.example/a')).toEqual({ contentType: 'image/jpeg', body: JPEG });
  });

  it('image/jpg with bytes that are not a JPEG is still refused', async () => {
    expect(await new MediaStore(dir, vi.fn(async () => ok('image/jpg', SVG))).get(ID, 'https://img.example/a')).toBeNull();
  });

  it.each([
    ['image/png', PNG, 'image/png'],
    ['image/jpeg', JPEG, 'image/jpeg'],
    ['image/gif', GIF, 'image/gif'],
    ['image/webp', WEBP, 'image/webp'],
    ['image/avif', AVIF, 'image/avif'],
    ['IMAGE/PNG; charset=binary', PNG, 'image/png'],
  ])('accepts %s with a matching signature', async (type, body, expected) => {
    const fetcher = vi.fn(async () => ok(type, body));
    const store = new MediaStore(dir, fetcher);
    expect(await store.get(ID, 'https://img.example/a')).toEqual({ contentType: expected, body });
    expect(existsSync(join(dir, `${sha1(ID)}.bin`))).toBe(true);
  });

  it('fetches with the image limits (3 MB, 8 s, image/*)', async () => {
    const fetcher = vi.fn(async (_u: string, _o: SafeFetchOptions) => ok('image/png', PNG));
    await new MediaStore(dir, fetcher).get(ID, 'https://img.example/a');
    expect(fetcher).toHaveBeenCalledWith('https://img.example/a', expect.objectContaining({ maxBytes: 3 * 1024 * 1024, timeoutMs: 8_000, accept: 'image/*' }));
    expect(fetcher.mock.calls[0]![1].lookup).toBeUndefined();
    expect((fetcher.mock.calls[0]![1] as { policy?: unknown }).policy).toBeUndefined();
  });

  it.each([
    ['SVG', 'image/svg+xml', SVG],
    ['SVG labelled as png', 'image/png', SVG],
    ['HTML served as image/jpeg', 'image/jpeg', HTML],
    ['a PNG served as text/html', 'text/html', PNG],
    ['a PNG without content type', '', PNG],
    ['an empty body', 'image/png', Buffer.alloc(0)],
    ['image/x-icon', 'image/x-icon', Buffer.from([0, 0, 1, 0, 1, 0])],
  ])('refuses %s and caches nothing usable', async (_n, type, body) => {
    const store = new MediaStore(dir, vi.fn(async () => ok(type, body)));
    expect(await store.get(ID, 'https://img.example/a')).toBeNull();
    expect(readdirSync(dir).filter((f) => f.endsWith('.bin'))).toEqual([]);
  });

  it('refuses when the fetch fails (too large, timeout, private…) without throwing', async () => {
    for (const code of ['too_large', 'timeout', 'private'] as const) {
      const store = new MediaStore(join(dir, code), vi.fn(async () => { throw new SafeFetchError(code, code); }));
      expect(await store.get(ID, 'https://img.example/a')).toBeNull();
    }
  });

  it('a cache hit is served from disk without a second fetch (even by a new instance)', async () => {
    const fetcher = vi.fn(async () => ok('image/png', PNG));
    expect(await new MediaStore(dir, fetcher).get(ID, 'https://img.example/a')).not.toBeNull();
    const again = await new MediaStore(dir, fetcher).get(ID, 'https://img.example/a');
    expect(again).toEqual({ contentType: 'image/png', body: PNG });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('file names come from sha1(itemId) only; no temp file is left behind', async () => {
    await new MediaStore(dir, vi.fn(async () => ok('image/png', PNG))).get(ID, 'https://img.example/../../etc/passwd');
    expect(readdirSync(dir).sort()).toEqual([`${sha1(ID)}.bin`, `${sha1(ID)}.json`]);
  });

  it('a changed image URL for the item is fetched again', async () => {
    const fetcher = vi.fn(async () => ok('image/png', PNG));
    const store = new MediaStore(dir, fetcher);
    await store.get(ID, 'https://img.example/a');
    await store.get(ID, 'https://img.example/b');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('a failure is cached for 1 h, then retried', async () => {
    let t = Date.UTC(2026, 11, 20);
    const fetcher = vi.fn(async () => ok('image/svg+xml', SVG));
    const store = new MediaStore(dir, fetcher, () => t);
    expect(await store.get(ID, 'https://img.example/a')).toBeNull();
    t += HOUR - 1000;
    expect(await new MediaStore(dir, fetcher, () => t).get(ID, 'https://img.example/a')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    t += 2000;
    fetcher.mockResolvedValueOnce(ok('image/png', PNG));
    expect(await store.get(ID, 'https://img.example/a')).toEqual({ contentType: 'image/png', body: PNG });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('concurrent requests for one item share a single fetch', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fetcher = vi.fn(async () => { await gate; return ok('image/png', PNG); });
    const store = new MediaStore(dir, fetcher);
    const all = Promise.all([1, 2, 3, 4, 5].map(() => store.get(ID, 'https://img.example/a')));
    release();
    const results = await all;
    expect(fetcher).toHaveBeenCalledTimes(1);
    for (const r of results) expect(r).toEqual({ contentType: 'image/png', body: PNG });
  });

  it('purge removes files older than 7 days and keeps recent ones', async () => {
    const now = Date.now();
    const store = new MediaStore(dir, vi.fn(async () => ok('image/png', PNG)), () => now);
    await store.get('b'.repeat(40), 'https://img.example/b');
    for (const f of ['old.bin', 'old.json', 'old.123.tmp']) {
      writeFileSync(join(dir, f), 'x');
      const t = (now - 8 * DAY) / 1000;
      utimesSync(join(dir, f), t, t);
    }
    await store.purge();
    expect(readdirSync(dir).sort()).toEqual([`${sha1('b'.repeat(40))}.bin`, `${sha1('b'.repeat(40))}.json`]);
  });

  it('purge also caps the total size, deleting the oldest files first', async () => {
    const now = Date.now();
    const store = new MediaStore(dir, undefined, () => now);
    for (let i = 0; i < 5; i++) {
      writeFileSync(join(dir, `f${i}.bin`), Buffer.alloc(100));
      const t = (now - (5 - i) * HOUR) / 1000; // f0 oldest … f4 newest, all younger than 7 days
      utimesSync(join(dir, `f${i}.bin`), t, t);
    }
    await store.purge(7 * DAY, 250);
    expect(readdirSync(dir).sort()).toEqual(['f3.bin', 'f4.bin']);
  });

  it('the default size cap is 300 MB', () => {
    expect(MEDIA_MAX_TOTAL_BYTES).toBe(300 * 1024 * 1024);
  });

  it('purge on a missing directory does nothing', async () => {
    await expect(new MediaStore(join(dir, 'nope')).purge()).resolves.toBeUndefined();
  });
});

describe('MediaStore with the real safeFetch against hostile servers', () => {
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/huge') {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.write(PNG);
        const chunk = Buffer.alloc(64 * 1024);
        let sent = 0;
        const pump = () => {
          while (sent < 50_000_000 && !res.destroyed) {
            sent += chunk.length;
            if (!res.write(chunk)) return void res.once('drain', pump);
          }
          res.end();
        };
        pump();
      } else if (req.url === '/drip') {
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        res.write(JPEG);
        const t = setInterval(() => res.write('x'), 20);
        res.on('close', () => clearInterval(t));
      } else if (req.url === '/svg') {
        res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(SVG);
      } else if (req.url === '/html-as-jpeg') {
        res.writeHead(200, { 'content-type': 'image/jpeg' }).end(HTML);
      } else if (req.url === '/png') {
        res.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  // TEST ONLY: reach the local server; every other address keeps the production check.
  const testFetch = (url: string, o: SafeFetchOptions) => safeFetch(url, {
    ...o, timeoutMs: Math.min(o.timeoutMs, 400), lookup: async () => ['127.0.0.1'],
    policy: { allowAddress: (ip) => ip === '127.0.0.1' || isPublicAddress(ip), allowPort: () => true },
  });

  it.each(['/huge', '/drip', '/svg', '/html-as-jpeg'])('%s is refused, nothing cached, no crash', async (path) => {
    const store = new MediaStore(dir, testFetch);
    expect(await store.get(ID, `http://img.test:${port}${path}`)).toBeNull();
    expect(readdirSync(dir).filter((f) => f.endsWith('.bin'))).toEqual([]);
  });

  it('a real PNG is relayed', async () => {
    const store = new MediaStore(dir, testFetch);
    expect(await store.get(ID, `http://img.test:${port}/png`)).toEqual({ contentType: 'image/png', body: PNG });
  });

  it('the production fetcher refuses an image URL on a private address (address rule, default ports)', async () => {
    const codes: string[] = [];
    const watched = async (url: string, o: SafeFetchOptions) => {
      try {
        return await safeFetch(url, o);
      } catch (err) {
        codes.push((err as SafeFetchError).code);
        throw err;
      }
    };
    const store = new MediaStore(dir, watched);
    expect(await store.get('c'.repeat(40), 'http://127.0.0.1/png')).toBeNull();
    expect(await store.get('d'.repeat(40), 'http://10.0.0.5/a.png')).toBeNull();
    expect(await store.get('e'.repeat(40), 'https://169.254.169.254/latest/meta-data/')).toBeNull();
    expect(codes).toEqual(['private', 'private', 'private']);
  });
});

describe('extractOgImage', () => {
  const base = 'https://news.example/articles/42';
  it.each([
    ['og:image by property', '<meta property="og:image" content="https://img.example/a.jpg">', 'https://img.example/a.jpg'],
    ['content before property', "<meta content='https://img.example/b.jpg' property='og:image' />", 'https://img.example/b.jpg'],
    ['og:image by name', '<META NAME="og:image" CONTENT="https://img.example/c.jpg">', 'https://img.example/c.jpg'],
    ['og:image:url fallback', '<meta property="og:image:url" content="https://img.example/d.jpg">', 'https://img.example/d.jpg'],
    ['twitter:image by name', '<meta name="twitter:image" content="https://img.example/e.jpg">', 'https://img.example/e.jpg'],
    ['twitter:image by property', '<meta property="twitter:image" content="https://img.example/f.jpg">', 'https://img.example/f.jpg'],
    ['relative URL', '<meta property="og:image" content="/img/g.png">', 'https://news.example/img/g.png'],
    ['protocol-relative URL', '<meta property="og:image" content="//cdn.example/h.png">', 'https://cdn.example/h.png'],
    ['entities decoded', '<meta property="og:image" content="https://img.example/i.jpg?a=1&amp;b=2">', 'https://img.example/i.jpg?a=1&b=2'],
    ['unquoted value', '<meta property=og:image content=https://img.example/j.jpg>', 'https://img.example/j.jpg'],
  ])('%s', (_n, html, expected) => {
    expect(extractOgImage(`<html><head><title>x</title>${html}</head></html>`, base)).toBe(expected);
  });

  it('prefers og:image over og:image:url over twitter:image, whatever the order in the page', () => {
    const html = '<meta name="twitter:image" content="https://img.example/tw.jpg"><meta property="og:image:url" content="https://img.example/url.jpg"><meta property="og:image" content="https://img.example/og.jpg">';
    expect(extractOgImage(html, base)).toBe('https://img.example/og.jpg');
    expect(extractOgImage(html.replace(/<meta property="og:image" [^>]+>/, ''), base)).toBe('https://img.example/url.jpg');
  });

  it.each(['javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///etc/passwd', 'ftp://img.example/a.jpg', ''])(
    'rejects %s and falls back to the next candidate', (bad) => {
      expect(extractOgImage(`<meta property="og:image" content="${bad}">`, base)).toBeNull();
      expect(extractOgImage(`<meta property="og:image" content="${bad}"><meta name="twitter:image" content="https://img.example/t.jpg">`, base))
        .toBe('https://img.example/t.jpg');
    },
  );

  it('returns null without any image meta', () => {
    expect(extractOgImage('<meta property="og:title" content="Hello"><meta name="description" content="x">', base)).toBeNull();
    expect(extractOgImage('', base)).toBeNull();
  });

  it('ignores meta tags past the first 200 KB', () => {
    expect(extractOgImage(`${' '.repeat(210_000)}<meta property="og:image" content="https://img.example/late.jpg">`, base)).toBeNull();
  });

  it('keeps positions right when lowercasing would change the length (İ)', () => {
    expect(extractOgImage('<title>İİİ</title><meta property="og:image" content="https://img.example/a.jpg">', base)).toBe('https://img.example/a.jpg');
    expect(extractOgImage('<title>İİİ</title><META PROPERTY="OG:IMAGE" CONTENT="https://img.example/b.jpg">', base)).toBe('https://img.example/b.jpg');
  });

  it('stays fast on hostile markup (bounded scan)', () => {
    const hostile = [
      '<meta '.repeat(200_000),
      `<meta property="og:image" content="${'a'.repeat(1_000_000)}`,
      `<meta ${'a='.repeat(300_000)}`,
      `<meta ${'x'.repeat(500_000)}`,
    ];
    const started = Date.now();
    for (const h of hostile) extractOgImage(h, base);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('GET /api/media/:id', () => {
  let db: Db;
  let cookie: string;
  let app: ReturnType<typeof createApp>;
  let fetcher: ReturnType<typeof vi.fn<(u: string, o: SafeFetchOptions) => Promise<SafeFetchResponse>>>;

  const insertItem = (id: string, imageUrl: string | null) => db.prepare(
    `INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at, image_url)
     VALUES ('https://feed.example/rss', ?, 'devweb', 'S', 'T', 'https://news.example/a', 1, 1, ?)`,
  ).run(id, imageUrl);

  beforeEach(async () => {
    db = openDb(':memory:');
    fetcher = vi.fn(async () => ok('image/png', PNG));
    app = createApp({ config: loadConfig({ NODE_ENV: 'test' }), db, verifyPassword: async () => true, media: new MediaStore(dir, fetcher) });
    const res = await app.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw' }),
    });
    cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  });
  afterEach(() => { db.close(); });

  it('401 without a session, before any lookup or fetch', async () => {
    insertItem(ID, 'https://img.example/a.png');
    const res = await app.request(`/api/media/${ID}`);
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('200 with the validated type, nosniff, a sandbox CSP and a private 7-day cache', async () => {
    insertItem(ID, 'https://img.example/a.png');
    const res = await app.request(`/api/media/${ID}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=604800');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    expect(fetcher).toHaveBeenCalledWith('https://img.example/a.png', expect.anything());
  });

  it('ignores the ?v= cache-buster of the topic image URL', async () => {
    insertItem(ID, 'https://img.example/a.png');
    const res = await app.request(`/api/media/${ID}?v=1a2b3c4d`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('404 JSON (no-store) for an unknown id, an item without image, a malformed id', async () => {
    insertItem('b'.repeat(40), null);
    for (const id of ['c'.repeat(40), 'b'.repeat(40), 'not-hex!', 'A'.repeat(40), 'a'.repeat(41), '..%2F..%2Fetc']) {
      const res = await app.request(`/api/media/${id}`, { headers: { cookie } });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('404 JSON (no-store) when the image is refused', async () => {
    insertItem(ID, 'https://img.example/a.svg');
    fetcher.mockResolvedValue(ok('image/svg+xml', SVG));
    const res = await app.request(`/api/media/${ID}`, { headers: { cookie } });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('other API routes keep no-store and the page CSP', async () => {
    const res = await app.request('/api/me', { headers: { cookie } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("img-src 'self' data:");
  });
});

describe('FeedPoller.discoverImages', () => {
  let db: Db;
  const feed: FeedConfig = { category: 'devweb', source: 'Src', url: 'https://feed.example/rss' };
  const T0 = Date.UTC(2026, 11, 20, 12);
  const rss = (n: number, withImage = new Set<number>()) => `<rss><channel>${Array.from({ length: n }, (_, i) =>
    `<item><title>Story ${i}</title><link>https://news.example/s${i}</link><pubDate>${new Date(T0 - i * 60_000).toUTCString()}</pubDate>${
      withImage.has(i) ? `<enclosure url="https://img.example/feed${i}.jpg" type="image/jpeg"/>` : ''}</item>`).join('')}</channel></rss>`;
  const feedFetch = (body: string) => (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
  const page = (img: string): SafeFetchResponse => ({
    status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(`<meta property="og:image" content="${img}">`), finalUrl: '',
  });
  const rows = () => db.prepare('SELECT link, image_url, image_checked FROM feed_items ORDER BY published_at DESC').all() as
    { link: string; image_url: string | null; image_checked: number }[];

  beforeEach(() => { db = openDb(':memory:'); });
  afterEach(() => { db.close(); });

  it('after refreshAll: at most 15 article pages, newest first, image_checked set, og:image stored', async () => {
    const pageFetch = vi.fn(async (url: string, _o: SafeFetchOptions) => ({ ...page('/og.png'), finalUrl: url }));
    const poller = new FeedPoller(db, [feed], feedFetch(rss(20)), () => T0, pageFetch);
    await poller.refreshAll();
    expect(pageFetch).toHaveBeenCalledTimes(15);
    expect(pageFetch.mock.calls.map((c) => c[0])).toEqual(Array.from({ length: 15 }, (_, i) => `https://news.example/s${i}`));
    expect(pageFetch.mock.calls[0]![1]).toEqual(expect.objectContaining({ maxBytes: 1_000_000, timeoutMs: 5_000 }));
    expect(pageFetch.mock.calls[0]![1].accept).toContain('text/html');
    const r = rows();
    expect(r.slice(0, 15).every((x) => x.image_checked === 1 && x.image_url === 'https://news.example/og.png')).toBe(true);
    expect(r.slice(15).every((x) => x.image_checked === 0 && x.image_url === null)).toBe(true);

    // Next cycle: only the 5 remaining items, each page fetched once in total.
    await poller.refreshAll();
    expect(pageFetch).toHaveBeenCalledTimes(20);
    await poller.refreshAll();
    expect(pageFetch).toHaveBeenCalledTimes(20);
    expect(rows().every((x) => x.image_checked === 1)).toBe(true);
  });

  it('items with a feed image are not fetched, and a later refresh keeps the discovered image', async () => {
    const pageFetch = vi.fn(async (url: string) => ({ ...page('https://img.example/og.jpg'), finalUrl: url }));
    const poller = new FeedPoller(db, [feed], feedFetch(rss(3, new Set([1]))), () => T0, pageFetch);
    await poller.refreshAll();
    expect(pageFetch.mock.calls.map((c) => c[0])).toEqual(['https://news.example/s0', 'https://news.example/s2']);
    await poller.refreshAll();
    expect(rows().map((x) => x.image_url)).toEqual(['https://img.example/og.jpg', 'https://img.example/feed1.jpg', 'https://img.example/og.jpg']);
  });

  it('failures, non-HTML pages and pages without og:image mark the item checked, never throw, log one line each', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pageFetch = vi.fn(async (url: string): Promise<SafeFetchResponse> => {
      if (url.endsWith('s0')) throw new SafeFetchError('private', 'refused');
      if (url.endsWith('s1')) throw new Error('weird');
      if (url.endsWith('s2')) return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('<meta property="og:image" content="https://img.example/x.jpg">'), finalUrl: url };
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>nothing</p>'), finalUrl: url };
    });
    const poller = new FeedPoller(db, [feed], feedFetch(rss(4)), () => T0, pageFetch);
    await expect(poller.refreshAll()).resolves.toBeUndefined();
    expect(rows().every((x) => x.image_checked === 1 && x.image_url === null)).toBe(true);
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it('resolves a relative og:image against the final URL after redirects', async () => {
    const pageFetch = vi.fn(async () => ({ ...page('img/cover.webp'), finalUrl: 'https://moved.example/post/' }));
    const poller = new FeedPoller(db, [feed], feedFetch(rss(1)), () => T0, pageFetch);
    await poller.refreshAll();
    expect(rows()[0]!.image_url).toBe('https://moved.example/post/img/cover.webp');
  });

  it('future-dated items cannot hog the slots (dates clamped to the fetch time in the ordering)', async () => {
    const insert = db.prepare(
      `INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at) VALUES (?, ?, 'devweb', 'Src', ?, ?, ?, ?)`,
    );
    for (let i = 0; i < 20; i++) insert.run(feed.url, `f${i}`, `Future ${i}`, `https://news.example/future${i}`, T0 + 365 * DAY, T0 - 2 * HOUR);
    insert.run(feed.url, 'now', 'Recent', 'https://news.example/recent', T0 - HOUR, T0 - HOUR);
    const pageFetch = vi.fn(async (url: string) => ({ ...page('/x.png'), finalUrl: url }));
    await new FeedPoller(db, [feed], feedFetch(rss(0)), () => T0, pageFetch).discoverImages(1);
    expect(pageFetch.mock.calls.map((c) => c[0])).toEqual(['https://news.example/recent']);
  });

  it('refreshSources() refreshes the feeds without discovery; refreshAll() does both', async () => {
    const pageFetch = vi.fn(async (url: string) => ({ ...page('/x.png'), finalUrl: url }));
    const poller = new FeedPoller(db, [feed], feedFetch(rss(2)), () => T0, pageFetch);
    await poller.refreshSources();
    expect(rows()).toHaveLength(2);
    expect(pageFetch).not.toHaveBeenCalled();
    await poller.refreshAll();
    expect(pageFetch).toHaveBeenCalledTimes(2);
  });

  it('discoverImages(limit) honours its limit', async () => {
    const pageFetch = vi.fn(async (url: string) => ({ ...page('/x.png'), finalUrl: url }));
    const poller = new FeedPoller(db, [feed], feedFetch(rss(6)), () => T0, async () => { throw new Error('not now'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await poller.refreshAll(); // marks the 6 items checked (failures)
    db.prepare('UPDATE feed_items SET image_checked = 0').run();
    const again = new FeedPoller(db, [feed], feedFetch(rss(6)), () => T0, pageFetch);
    await again.discoverImages(2);
    expect(pageFetch).toHaveBeenCalledTimes(2);
  });
});
