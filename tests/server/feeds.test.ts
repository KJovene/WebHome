import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../../server/db.js';
import { cleanTitle, parseFeed, toSummary } from '../../server/feeds/parse.js';
import { FeedPoller, NEWS_PER_CATEGORY, type FeedConfig } from '../../server/feeds/poller.js';
import { loadFeeds, loadLinks } from '../../server/siteConfig.js';

// refreshAll() ends with article-page image discovery: these tests must never reach the network.
vi.mock('../../server/media/safeFetch.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/media/safeFetch.js')>()),
  safeFetch: vi.fn(async (url: string) => ({ status: 200, headers: { 'content-type': 'text/plain' }, body: Buffer.alloc(0), finalUrl: url })),
}));

const fx = (name: string): string =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../fixtures/feeds', name), 'utf8');

describe('richer items', () => {
  const items = parseFeed(fx('rich.xml'), 'devweb', 'Rich');
  const by = (t: string) => items.find((i) => i.title === t)!;

  it('Smashing: media:content wins over enclosure; summary is plain text', () => {
    const i = by('Smashing piece');
    expect(i.imageUrl).toBe('https://archive.smashing.media/img/a.png');
    expect(i.summary).toBe('Learn about grid étonnant layouts.');
    expect(i.points).toBeNull();
  });
  it('Korben: enclosure image beats content:encoded; double-encoded summary decoded', () => {
    expect(by('Korben piece').imageUrl).toBe('https://korben.info/img/c.jpg');
    expect(by('Korben piece').summary).toBe('Court résumé');
  });
  it('falls back to the first <img src> of content:encoded, resolved against the link', () => {
    expect(by('Body image only').imageUrl).toBe('https://korben.info/wp/inline.jpg');
  });
  it('accepts a typeless media:content by image extension, ignoring the query string', () => {
    expect(by('THN piece').imageUrl).toBe('https://blogger.googleusercontent.com/img/d.jpg?w=300');
  });
  it('rejects non-image media and javascript:/data: image URLs', () => {
    expect(by('Video not image').imageUrl).toBeNull();
    expect(by('Evil image').imageUrl).toBeNull();
  });
  it('hnrss: points and comments parsed, summary null', () => {
    const i = by('HN story');
    expect([i.points, i.comments, i.summary]).toEqual([312, 107, null]);
  });
  it('CERT-FR: summary from a plain-text description', () => {
    expect(by('CERT-FR avis').summary).toBe('Multiples vulnérabilités dans le noyau Linux');
    expect(by('CERT-FR avis').imageUrl).toBeNull();
  });
  it('does not treat "Key Points: 5" in a normal article as HN points', () => {
    const xml = '<rss><channel><item><title>T</title><link>https://e.com/k</link><description>Key Points: 5 and more</description></item></channel></rss>';
    const i = parseFeed(xml, 'devweb', 'S')[0]!;
    expect([i.points, i.comments, i.summary]).toEqual([null, null, 'Key Points: 5 and more']);
  });
  it('requires the HN host and caps counts', () => {
    const d = '<description><![CDATA[<p>Points: 999999999</p><p># Comments: 3</p>]]></description>';
    const off = parseFeed(`<rss><channel><item><title>T</title><link>https://e.com/h</link>${d}</item></channel></rss>`, 'devweb', 'S')[0]!;
    expect(off.points).toBeNull();
    const on = parseFeed(`<rss><channel><item><title>T</title><link>https://e.com/h</link><comments>https://news.ycombinator.com/item?id=2</comments>${d}</item></channel></rss>`, 'devweb', 'S')[0]!;
    expect([on.points, on.comments]).toEqual([100_000, 3]);
  });
  it('hostile input stays fast', () => {
    const time = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
    expect(time(() => toSummary('<'.repeat(200_000)))).toBeLessThan(200);
    expect(time(() => cleanTitle('<'.repeat(200_000)))).toBeLessThan(200);
    const xml = `<rss><channel><item><title>T</title><link>https://e.com/i</link><description><![CDATA[${'<img '.repeat(400_000)}]]></description></item></channel></rss>`;
    expect(time(() => parseFeed(xml, 'devweb', 'S'))).toBeLessThan(300);
  });
  it('toSummary drops a trailing unterminated tag fragment left by the cut', () => {
    expect(toSummary('Un chapeau <a href="https://exemple.test/lien-coupé')).toBe('Un chapeau');
    expect(toSummary('<p>Texte</p> suite <img src="x')).toBe('Texte suite');
  });

  it('toSummary never leaves a lone surrogate', () => {
    const s = toSummary('😀'.repeat(300))!;
    expect(s.endsWith('…')).toBe(true);
    expect(/[\ud800-\udbff]…$/.test(s)).toBe(false);
  });
  it('toSummary cuts at a word with an ellipsis, decodes entities, never keeps tags', () => {
    const long = toSummary(`<p>${'mot '.repeat(100)}</p>`)!;
    expect(long.length).toBeLessThanOrEqual(280);
    expect(long.endsWith('mot…')).toBe(true);
    expect(toSummary('caf&eacute;  <i>au</i>\n lait')).toBe('café au lait');
    expect(toSummary(' <br/> ')).toBeNull();
  });
});

describe('parseFeed', () => {
  it('parses RSS 2.0', () => {
    const items = parseFeed(fx('rss.xml'), 'devweb', 'Demo');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      category: 'devweb', source: 'Demo', title: 'Premier article', link: 'https://example.com/a',
      publishedAt: Date.parse('2026-12-16T10:00:00Z'),
    });
    expect(items[0]!.id).toMatch(/^[0-9a-f]{40}$/);
  });

  it('handles a single-item feed', () => {
    expect(parseFeed(fx('single.xml'), 'cyber', 'One').map((i) => i.title)).toEqual(['Seul article']);
  });

  it('parses Atom: html title, rel=alternate, updated/published', () => {
    const items = parseFeed(fx('atom.xml'), 'devweb', 'Atom');
    expect(items.map((i) => i.link)).toEqual(['https://example.com/atom-1', 'https://example.com/atom-2']);
    expect(items[0]!.title).toBe('Atom entry & co');
    expect(items[0]!.publishedAt).toBe(Date.parse('2026-12-14T08:00:00Z'));
    expect(items[1]!.publishedAt).toBe(Date.parse('2026-12-13T08:00:00Z'));
  });

  it('decodes entities, strips tags, drops javascript: links, nulls bad dates', () => {
    const items = parseFeed(fx('hostile.xml'), 'cyber', 'Hostile');
    expect(items.map((i) => i.link)).toEqual(['https://example.com/ok', 'https://example.com/nodate', 'https://example.com/baddate']);
    const title = items[0]!.title;
    expect(title).toContain("Tom & Jerry 'quoted' 'x' bold");
    expect(title).not.toMatch(/[<>]/);
    expect(title).toContain('cdata');
    expect(items[1]!.publishedAt).toBeNull();
    expect(items[2]!.publishedAt).toBeNull();
  });

  it('uses the <source> element as publisher (Google News)', () => {
    expect(parseFeed(fx('google.xml'), 'devweb', 'Google Actualités')[0]!.source).toBe('Le Monde');
  });

  it('caps titles at 300 characters', () => {
    const xml = `<rss><channel><item><title>${'x'.repeat(500)}</title><link>https://e.com/1</link></item></channel></rss>`;
    expect(parseFeed(xml, 'devweb', 'S')[0]!.title).toHaveLength(300);
  });

  it('decodes the full HTML named-entity set', () => {
    const xml = '<rss><channel><item><title>&euro; &ocirc; &icirc; &uuml; &copy; &trade;</title><link>https://e.com/1</link></item></channel></rss>';
    expect(parseFeed(xml, 'devweb', 'S')[0]!.title).toBe('€ ô î ü © ™');
  });

  it('accepts a CDATA body quoting <!ENTITY but rejects a real DOCTYPE entity', () => {
    const xml = '<?xml version="1.0"?><rss><channel><item><title>XXE</title><link>https://e.com/x</link><description><![CDATA[<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]>]]></description></item></channel></rss>';
    expect(parseFeed(xml, 'cyber', 'S')).toHaveLength(1);
    expect(() => parseFeed(fx('entity-bomb.xml'), 'cyber', 'S')).toThrow(/entity/i);
  });

  it('never expands DOCTYPE entities, even with a comment hiding the DOCTYPE', () => {
    const bypass = '<?xml version="1.0"?><!-- <rss> --><!DOCTYPE r [<!ENTITY x "PWNED">]><rss><channel><item><title>a &x; b</title><link>https://e.com/1</link></item></channel></rss>';
    const plain = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x "PWNED">]><rss><channel><item><title>a &x; b</title><link>https://e.com/1</link></item></channel></rss>';
    for (const xml of [bypass, plain]) {
      let titles: string[] = [];
      try { titles = parseFeed(xml, 'cyber', 'S').map((i) => i.title); } catch { /* rejected is fine */ }
      expect(titles.join()).not.toContain('PWNED');
    }
    expect(() => parseFeed(bypass, 'cyber', 'S')).toThrow(/entity/i);
  });

  it('decodes &amp; in link hrefs and still strips escaped markup', () => {
    const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">&lt;b&gt;x&lt;/b&gt;</title><link rel="alternate" href="https://e.com/?a=1&amp;b=2"/></entry></feed>';
    const [item] = parseFeed(xml, 'devweb', 'S');
    expect(item!.link).toBe('https://e.com/?a=1&b=2');
    expect(item!.title).toBe('x');
  });

  it('throws on malformed XML, non-feeds and entity declarations', () => {
    expect(() => parseFeed(fx('malformed.xml'), 'devweb', 'S')).toThrow();
    expect(() => parseFeed('<html><body/></html>', 'devweb', 'S')).toThrow(/RSS or Atom/);
    expect(() => parseFeed(fx('entity-bomb.xml'), 'devweb', 'S')).toThrow(/entity/i);
  });
});

const feedA: FeedConfig = { category: 'devweb', source: 'A', url: 'https://a.test/feed' };
const feedB: FeedConfig = { category: 'devweb', source: 'B', url: 'https://b.test/feed' };
const feedC: FeedConfig = { category: 'cyber', source: 'C', url: 'https://c.test/feed' };

const xmlRes = (body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, { status: 200, headers });

describe('FeedPoller', () => {
  let db: Db;
  beforeEach(() => { db = openDb(':memory:'); vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('marks a bad feed in feedErrors while the others are still returned', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u === feedA.url) return xmlRes(fx('malformed.xml'));
      if (u === feedB.url) return xmlRes(fx('rss.xml'));
      throw new Error('network down');
    });
    const poller = new FeedPoller(db, [feedA, feedB, feedC], fetchFn as unknown as typeof fetch, () => Date.UTC(2026, 11, 17));
    await expect(poller.refreshAll()).resolves.toBeUndefined();
    const { news, feedErrors } = poller.snapshot(14);
    expect(feedErrors).toEqual([{ source: 'A', category: 'devweb' }, { source: 'C', category: 'cyber' }]);
    expect(news.devweb.map((i) => i.title)).toEqual(['Premier article', 'Second article']);
    expect(news.cyber).toEqual([]);
  });

  it('sends a User-Agent and conditional headers; 304 keeps prior items', async () => {
    const calls: RequestInit[] = [];
    const responses = [
      xmlRes(fx('rss.xml'), { ETag: '"v1"', 'Last-Modified': 'Wed, 16 Dec 2026 10:00:00 GMT' }),
      new Response(null, { status: 304 }),
    ];
    const fetchFn = vi.fn(async (_u: unknown, init?: RequestInit) => { calls.push(init!); return responses.shift()!; });
    const poller = new FeedPoller(db, [feedA], fetchFn as unknown as typeof fetch);
    await poller.refreshAll();
    await poller.refreshAll();
    const h0 = calls[0]!.headers as Record<string, string>;
    const h1 = calls[1]!.headers as Record<string, string>;
    expect(h0['User-Agent']).toBe('WebHome/1.0 (+feed reader)');
    expect(h0['If-None-Match']).toBeUndefined();
    expect(h1['If-None-Match']).toBe('"v1"');
    expect(h1['If-Modified-Since']).toBe('Wed, 16 Dec 2026 10:00:00 GMT');
    const { news, feedErrors } = poller.snapshot(14);
    expect(news.devweb).toHaveLength(2);
    expect(feedErrors).toEqual([]);
  });

  it('keeps previous items on error, then clears the error on recovery', async () => {
    const seq: Array<Response | Error> = [xmlRes(fx('rss.xml')), new Error('boom'), new Response('nope', { status: 500 }), xmlRes(fx('rss.xml'))];
    const fetchFn = vi.fn(async () => { const r = seq.shift()!; if (r instanceof Error) throw r; return r; });
    const poller = new FeedPoller(db, [feedA], fetchFn as unknown as typeof fetch);
    await poller.refreshAll();
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([{ source: 'A', category: 'devweb' }]);
    expect(poller.snapshot(14).news.devweb).toHaveLength(2);
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([{ source: 'A', category: 'devweb' }]);
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([]);
  });

  it('sorts by date desc (an undated item counts from its fetch time), merging sources, limited to perCategory', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) =>
      xmlRes(String(url) === feedA.url ? fx('hostile.xml') : fx('rss.xml')));
    const poller = new FeedPoller(db, [feedA, feedB], fetchFn as unknown as typeof fetch, () => Date.UTC(2026, 11, 18));
    await poller.refreshAll();
    const titles = poller.snapshot(14).news.devweb.map((i) => i.title);
    expect(titles.slice(0, 2).sort()).toEqual(['Bad date', 'No date']);
    expect(titles.slice(2)).toEqual([expect.stringContaining('Tom'), 'Premier article', 'Second article']);
    expect(poller.snapshot(2).news.devweb).toHaveLength(2);
  });

  it('shows the Google News publisher as source', async () => {
    const feed: FeedConfig = { category: 'devweb', source: 'Google Actualités', url: 'https://g.test/rss' };
    const poller = new FeedPoller(db, [feed], (async () => xmlRes(fx('google.xml'))) as unknown as typeof fetch);
    await poller.refreshAll();
    expect(poller.snapshot(14).news.devweb[0]!.source).toBe('Le Monde');
  });

  it('serves up to 30 titles per column (the veille page; the overview slices them)', async () => {
    const items = Array.from({ length: 45 }, (_, i) =>
      `<item><title>titre ${i}</title><link>https://e.com/${i}</link><pubDate>${new Date(Date.UTC(2026, 0, 1, 0, i)).toUTCString()}</pubDate></item>`).join('');
    const poller = new FeedPoller(db, [feedA], (async () => xmlRes(`<rss><channel>${items}</channel></rss>`)) as unknown as typeof fetch);
    await poller.refreshAll();
    expect(NEWS_PER_CATEGORY).toBe(30);
    const { news } = poller.snapshot(NEWS_PER_CATEGORY);
    expect(news.devweb).toHaveLength(30);
    expect(news.devweb[0]!.title).toBe('titre 44');
  });

  it('keeps only the 50 newest items per source', async () => {
    const items = Array.from({ length: 60 }, (_, i) =>
      `<item><title>t${i}</title><link>https://e.com/${i}</link><pubDate>${new Date(Date.UTC(2026, 0, 1, 0, i)).toUTCString()}</pubDate></item>`).join('');
    const poller = new FeedPoller(db, [feedA], (async () => xmlRes(`<rss><channel>${items}</channel></rss>`)) as unknown as typeof fetch);
    await poller.refreshAll();
    const { news } = poller.snapshot(100);
    expect(news.devweb).toHaveLength(50);
    expect(news.devweb[0]!.title).toBe('t59');
    expect(news.devweb.at(-1)!.title).toBe('t10');
  });
});

describe('FeedPoller isolation and limits', () => {
  let db: Db;
  beforeEach(() => { db = openDb(':memory:'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  const asFetch = (f: unknown): typeof fetch => f as typeof fetch;

  it('prunes a Google feed to 50 even when every item has another publisher', async () => {
    const feed: FeedConfig = { category: 'devweb', source: 'Google Actualités', url: 'https://g.test/rss' };
    const items = Array.from({ length: 60 }, (_, i) =>
      `<item><title>t${i}</title><link>https://g.test/a${i}</link><pubDate>${new Date(Date.UTC(2026, 0, 1, 0, i)).toUTCString()}</pubDate><source url="https://p${i}.fr">Pub ${i}</source></item>`).join('');
    const poller = new FeedPoller(db, [feed], asFetch(async () => xmlRes(`<rss><channel>${items}</channel></rss>`)));
    await poller.refreshAll();
    expect(db.prepare('SELECT COUNT(*) AS n FROM feed_items').get()).toEqual({ n: 50 });
  });

  it('a publisher named like another feed does not prune that feed', async () => {
    const real: FeedConfig = { category: 'devweb', source: 'Badzine', url: 'https://b.test/rss' };
    const goog: FeedConfig = { category: 'devweb', source: 'Google', url: 'https://g.test/rss' };
    const many = Array.from({ length: 60 }, (_, i) =>
      `<item><title>g${i}</title><link>https://g.test/${i}</link><pubDate>${new Date(Date.UTC(2026, 5, 1, 0, i)).toUTCString()}</pubDate><source url="https://x.fr">Badzine</source></item>`).join('');
    const poller = new FeedPoller(db, [real, goog], asFetch(async (u: string) =>
      xmlRes(u === real.url ? fx('rss.xml') : `<rss><channel>${many}</channel></rss>`)));
    await poller.refreshAll();
    expect(db.prepare('SELECT COUNT(*) AS n FROM feed_items WHERE feed_url = ?').get(real.url)).toEqual({ n: 2 });
  });

  it('keeps each feed\'s own row and category for a shared link, shown once', async () => {
    const hn: FeedConfig = { category: 'devweb', source: 'Hacker News', url: 'https://hn.test/rss' };
    const bc: FeedConfig = { category: 'cyber', source: 'BleepingComputer', url: 'https://bc.test/rss' };
    const body = (t: string) => `<rss><channel><item><title>${t}</title><link>https://shared.test/post</link><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    let bcCalls = 0;
    const poller = new FeedPoller(db, [hn, bc], asFetch(async (u: string) => {
      if (u === bc.url) return bcCalls++ === 0 ? xmlRes(body('Cyber view'), { ETag: '"1"' }) : new Response(null, { status: 304 });
      return xmlRes(body('HN view'));
    }));
    await poller.refreshAll();
    await poller.refreshAll();
    const { news } = poller.snapshot(14);
    expect(news.devweb.map((i) => [i.source, i.title])).toEqual([['Hacker News', 'HN view']]);
    expect(news.cyber.map((i) => [i.source, i.title])).toEqual([['BleepingComputer', 'Cyber view']]);
  });

  it('dedupes the same link across feeds of one category', async () => {
    const a: FeedConfig = { category: 'devweb', source: 'A', url: 'https://a.test/f' };
    const b: FeedConfig = { category: 'devweb', source: 'B', url: 'https://b.test/f' };
    const poller = new FeedPoller(db, [a, b], asFetch(async () => xmlRes(fx('rss.xml'))));
    await poller.refreshAll();
    expect(poller.snapshot(14).news.devweb).toHaveLength(2);
  });

  it('rejects an oversized streamed body, others unaffected', async () => {
    const big = new ReadableStream<Uint8Array>({
      pull(c) { c.enqueue(new Uint8Array(1_000_000).fill(32)); },
    });
    const poller = new FeedPoller(db, [feedA, feedB], asFetch(async (u: string) =>
      u === feedA.url ? new Response(big, { status: 200 }) : xmlRes(fx('rss.xml'))));
    await poller.refreshAll();
    const { news, feedErrors } = poller.snapshot(14);
    expect(feedErrors).toEqual([{ source: 'A', category: 'devweb' }]);
    expect(news.devweb).toHaveLength(2);
  });

  it('rejects an oversized Content-Length without reading the body', async () => {
    const read = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull() { read(); } }, { highWaterMark: 0 });
    const res = new Response(body, { status: 200, headers: { 'Content-Length': '99999999' } });
    const poller = new FeedPoller(db, [feedA], asFetch(async () => res));
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([{ source: 'A', category: 'devweb' }]);
    expect(read).not.toHaveBeenCalled();
  });

  it('marks a 200 HTML body as an error', async () => {
    const poller = new FeedPoller(db, [feedA], asFetch(async () => xmlRes('<!doctype html><html><body>Login</body></html>')));
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([{ source: 'A', category: 'devweb' }]);
  });
});

describe('FeedPoller topics and une', () => {
  let db: Db;
  beforeEach(() => { db = openDb(':memory:'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  const asFetch = (f: unknown): typeof fetch => f as typeof fetch;
  const cyber: FeedConfig = { category: 'cyber', source: 'Zataz', url: 'https://z.test/rss' };
  const T0 = Date.UTC(2026, 11, 17, 12);
  const MIN = 60_000;
  const H = 3_600_000;
  const rssOf = (items: Array<{ title: string; link: string; date: number }>) =>
    `<rss><channel>${items.map((i) =>
      `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${new Date(i.date).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
  const alertTitle = 'Faille zero-day activement exploitée dans Zorbo';

  it('serves grouped, tagged and scored topics, with the une ids and an image through the relay', async () => {
    const xml = rssOf([
      { title: alertTitle, link: 'https://z.test/zorbo', date: T0 - 2 * H },
      { title: 'Quokka', link: 'https://z.test/quokka', date: T0 - 3 * H },
    ]);
    const poller = new FeedPoller(db, [cyber], asFetch(async () => xmlRes(xml)), () => T0);
    await poller.refreshAll();
    db.prepare("UPDATE feed_items SET image_url = 'https://z.test/zorbo.jpg' WHERE link = 'https://z.test/zorbo'").run();
    const { news, une, feedErrors } = poller.snapshot();
    const [top, other] = news.cyber;
    expect(top).toMatchObject({ title: alertTitle, source: 'Zataz', category: 'cyber', publishedAt: T0 - 2 * H, important: true, otherSources: [] });
    expect(top!.score).toBeGreaterThanOrEqual(6);
    expect(top!.tags.map((t) => t.label)).toContain('Exploitée');
    expect(top!.id).toMatch(/^cyber:[0-9a-f]{40}$/);
    expect(top!.image).toMatch(/^\/api\/media\/[0-9a-f]{40}\?v=[0-9a-f]{8}$/);
    expect(top!.image).toContain(top!.id.slice('cyber:'.length));
    expect(other).toMatchObject({ title: 'Quokka', image: null, score: 0, important: false, tags: [] });
    expect(une).toEqual([top!.id]);
    expect(news.devweb).toEqual([]);
    expect(feedErrors).toEqual([]);
  });

  it('keeps a une topic in its column when 30 newer topics push it past the cut', async () => {
    const fillers = Array.from({ length: 34 }, (_, i) => ({
      title: `Zephyr${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`,
      link: `https://z.test/f${i}`, date: T0 - (i + 1) * MIN,
    }));
    const xml = rssOf([...fillers, { title: alertTitle, link: 'https://z.test/zorbo', date: T0 - 20 * H }]);
    const poller = new FeedPoller(db, [cyber], asFetch(async () => xmlRes(xml)), () => T0);
    await poller.refreshAll();
    const { news, une } = poller.snapshot(NEWS_PER_CATEGORY);
    expect(une).toHaveLength(1);
    // 30 by date + the rescued une topic, still sorted newest first.
    expect(news.cyber).toHaveLength(31);
    const rescued = news.cyber.find((t) => t.id === une[0])!;
    expect(rescued.title).toBe(alertTitle);
    expect(news.cyber.at(-1)).toBe(rescued);
    const dates = news.cyber.map((t) => t.publishedAt);
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    // A plain topic past the cut stays out.
    expect(news.cyber.some((t) => t.title === fillers[33]!.title)).toBe(false);
  });

  it('is empty without une when nothing is important', async () => {
    const poller = new FeedPoller(db, [cyber], asFetch(async () => xmlRes(rssOf([{ title: 'Quokka', link: 'https://z.test/q', date: T0 - H }]))), () => T0);
    await poller.refreshAll();
    expect(poller.snapshot().une).toEqual([]);
  });

  it('groups the same story from two feeds of a column into one topic with both outlets', async () => {
    const a: FeedConfig = { category: 'cyber', source: 'Zataz', url: 'https://z.test/rss' };
    const b: FeedConfig = { category: 'cyber', source: 'Korben', url: 'https://k.test/rss' };
    const xml = rssOf([{ title: 'Faille CVE-2026-1111 dans Zorbo', link: 'https://x.test/1', date: T0 - H }]);
    const xml2 = rssOf([{ title: 'CVE-2026-1111 : Zorbo corrige une faille', link: 'https://y.test/1', date: T0 - 2 * H }]);
    const poller = new FeedPoller(db, [a, b], asFetch(async (u: string) => xmlRes(u === a.url ? xml : xml2)), () => T0);
    await poller.refreshAll();
    const { news } = poller.snapshot();
    expect(news.cyber).toHaveLength(1);
    expect(news.cyber[0]!.otherSources).toEqual(['Zataz']);
    expect(news.cyber[0]!.source).toBe('Korben');
  });
});

describe('FeedPoller and config changes (boot reconciliation)', () => {
  let db: Db;
  beforeEach(() => { db = openDb(':memory:'); });
  const asFetch = (f: unknown): typeof fetch => f as typeof fetch;
  const rows = () => db.prepare('SELECT feed_url, category FROM feed_items ORDER BY feed_url, id').all() as { feed_url: string; category: string }[];
  const metaUrls = () => (db.prepare('SELECT url FROM feed_meta ORDER BY url').all() as { url: string }[]).map((r) => r.url);

  it('drops the items of a feed removed from the config, and its conditional-request state', async () => {
    const gone: FeedConfig = { category: 'devweb', source: 'Gone', url: 'https://gone.test/rss' };
    const kept: FeedConfig = { category: 'devweb', source: 'Kept', url: 'https://kept.test/rss' };
    const both = new FeedPoller(db, [gone, kept], asFetch(async () => xmlRes(fx('rss.xml'), { etag: '"v1"' })));
    await both.refreshAll();
    expect(new Set(rows().map((r) => r.feed_url))).toEqual(new Set([gone.url, kept.url]));

    const after = new FeedPoller(db, [kept], asFetch(async () => xmlRes(fx('rss.xml'))));
    expect(new Set(rows().map((r) => r.feed_url))).toEqual(new Set([kept.url]));
    expect(metaUrls()).toEqual([kept.url]);
    expect(after.snapshot(14).news.devweb.map((i) => i.source)).toEqual(['Kept', 'Kept']);
  });

  it('moves the items of a feed configured in another column', async () => {
    const before: FeedConfig = { category: 'devweb', source: 'Mover', url: 'https://mover.test/rss' };
    await new FeedPoller(db, [before], asFetch(async () => xmlRes(fx('rss.xml')))).refreshAll();
    const moved = new FeedPoller(db, [{ ...before, category: 'cyber' }], asFetch(async () => xmlRes(fx('rss.xml'))));
    expect(rows().map((r) => r.category)).toEqual(['cyber', 'cyber']);
    const { news } = moved.snapshot(14);
    expect(news.devweb).toEqual([]);
    expect(news.cyber.map((i) => i.category)).toEqual(['cyber', 'cyber']);
  });

  it('snapshot only serves configured feeds, even for rows written behind its back', async () => {
    const feed: FeedConfig = { category: 'devweb', source: 'Mine', url: 'https://mine.test/rss' };
    const poller = new FeedPoller(db, [feed], asFetch(async () => xmlRes(fx('rss.xml'))));
    await poller.refreshAll();
    db.prepare(`INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at)
                VALUES ('https://stranger.test/rss', 'x', 'devweb', 'Stranger', 'Intrus', 'https://s.test/1', ?, ?)`)
      .run(Date.UTC(2030, 0, 1), Date.now());
    expect(poller.snapshot(14).news.devweb.map((i) => i.source)).toEqual(['Mine', 'Mine']);
  });

  it('serves exactly the devweb and cyber columns', () => {
    expect(Object.keys(new FeedPoller(db, []).snapshot(14).news).sort()).toEqual(['cyber', 'devweb']);
  });

  it('drops the rows of the retired badminton feeds at boot', () => {
    db.prepare(`INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at)
                VALUES ('https://www.badzine.net/feed/', 'b1', 'badminton', 'Badzine', 'Vieux match', 'https://b.test/1', 1, 1)`).run();
    db.prepare('INSERT INTO feed_meta (url, etag) VALUES (?, ?)').run('https://www.badzine.net/feed/', '"x"');
    const feed: FeedConfig = { category: 'devweb', source: 'Mine', url: 'https://mine.test/rss' };
    const poller = new FeedPoller(db, [feed]);
    expect(rows()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM feed_meta').get()).toEqual({ n: 0 });
    expect(Object.keys(poller.snapshot(14).news).sort()).toEqual(['cyber', 'devweb']);
  });

  it('an empty config empties the cache', async () => {
    const feed: FeedConfig = { category: 'devweb', source: 'Mine', url: 'https://mine.test/rss' };
    await new FeedPoller(db, [feed], asFetch(async () => xmlRes(fx('rss.xml')))).refreshAll();
    new FeedPoller(db, []);
    expect(rows()).toEqual([]);
  });
});

describe('site config', () => {
  it('loads and validates the shipped config files', () => {
    const feeds = loadFeeds();
    expect(feeds.length).toBe(11);
    expect(new Set(feeds.map((f) => f.category))).toEqual(new Set(['devweb', 'cyber']));
    expect(JSON.stringify(feeds)).not.toMatch(/badminton/i);
    const links = loadLinks();
    expect(links.map((g) => g.title)).toEqual(['Mes sites', 'Admin (VPN)', 'Outils']);
    expect(links[1]!.links.every((l) => l.vpn)).toBe(true);
  });

  it('rejects the retired badminton category', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'feeds.json'), JSON.stringify([{ category: 'badminton', source: 'x', url: 'https://x.test/rss' }]));
    expect(() => loadFeeds(dir)).toThrow(/feeds\.json is invalid/);
  });

  it('fails fast with a clear error when malformed', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(dir, 'feeds.json'), JSON.stringify([{ category: 'nope', source: 'x', url: 'ftp://x' }]));
    writeFileSync(join(dir, 'links.json'), '{not json');
    expect(() => loadFeeds(dir)).toThrow(/feeds\.json is invalid/);
    expect(() => loadLinks(dir)).toThrow(/links\.json/);
  });
});

describe('headline cleanup (fix round 1)', () => {
  let db: Db;
  beforeEach(() => { db = openDb(':memory:'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  const asFetch = (f: unknown): typeof fetch => f as typeof fetch;
  const rss = (items: Array<{ title: string; link: string; date: number; publisher?: string }>) =>
    `<rss><channel>${items.map((i) =>
      `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${new Date(i.date).toUTCString()}</pubDate>${
        i.publisher ? `<source url="https://p.example">${i.publisher}</source>` : ''}</item>`).join('')}</channel></rss>`;
  const H = 3_600_000;
  const T0 = Date.UTC(2026, 11, 17, 12);

  it('strips a trailing " - <source>" or " | <source>" when it repeats the source, and only then', () => {
    const xml = rss([
      { title: 'Etihad Replaces HSBC As BWF World Tour’s Title Sponsor - Howl.Link', link: 'https://g.test/1', date: T0, publisher: 'Howl.Link' },
      { title: 'Chambéry finit l’année en beauté | le dauphiné libéré ', link: 'https://g.test/2', date: T0, publisher: 'Le Dauphiné Libéré' },
      { title: 'Rust 1.80 - what is new', link: 'https://g.test/3', date: T0, publisher: 'Korben' },
      { title: 'Howl.Link', link: 'https://g.test/4', date: T0, publisher: 'Howl.Link' },
    ]);
    expect(parseFeed(xml, 'devweb', 'Google News').map((i) => i.title)).toEqual([
      'Etihad Replaces HSBC As BWF World Tour’s Title Sponsor',
      'Chambéry finit l’année en beauté',
      'Rust 1.80 - what is new',
      'Howl.Link',
    ]);
    // Without a <source>, the feed's own name is the source.
    expect(parseFeed(rss([{ title: 'Nouvelle faille - Zataz', link: 'https://z.test/1', date: T0 }]), 'cyber', 'Zataz')[0]!.title)
      .toBe('Nouvelle faille');
  });

  it('clamps a future publication date to the fetch time and keeps it there on later refreshes', async () => {
    const xml = rss([
      { title: 'Du futur', link: 'https://a.test/future', date: T0 + 24 * H },
      { title: 'Normal', link: 'https://a.test/normal', date: T0 - H },
    ]);
    let now = T0;
    const poller = new FeedPoller(db, [feedA], asFetch(async () => xmlRes(xml)), () => now);
    await poller.refreshAll();
    const first = Object.fromEntries(poller.snapshot(14).news.devweb.map((i) => [i.title, i.publishedAt]));
    expect(first).toEqual({ 'Du futur': T0, Normal: T0 - H });
    now = T0 + 2 * H;
    await poller.refreshAll();
    const again = Object.fromEntries(poller.snapshot(14).news.devweb.map((i) => [i.title, i.publishedAt]));
    expect(again).toEqual({ 'Du futur': T0, Normal: T0 - H });
  });
});
