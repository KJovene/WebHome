import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../../server/db.js';
import { parseFeed } from '../../server/feeds/parse.js';
import { FeedPoller, type FeedConfig } from '../../server/feeds/poller.js';
import { loadFeeds, loadLinks } from '../../server/siteConfig.js';

const fx = (name: string): string =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../fixtures/feeds', name), 'utf8');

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
    expect(parseFeed(fx('google.xml'), 'badminton', 'Google Actualités')[0]!.source).toBe('Le Monde');
  });

  it('caps titles at 300 characters', () => {
    const xml = `<rss><channel><item><title>${'x'.repeat(500)}</title><link>https://e.com/1</link></item></channel></rss>`;
    expect(parseFeed(xml, 'devweb', 'S')[0]!.title).toHaveLength(300);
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
    const poller = new FeedPoller(db, [feedA, feedB, feedC], fetchFn as unknown as typeof fetch, () => 1000);
    await expect(poller.refreshAll()).resolves.toBeUndefined();
    const { news, feedErrors } = poller.snapshot(14);
    expect(feedErrors.sort()).toEqual(['A', 'C']);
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
    expect(poller.snapshot(14).feedErrors).toEqual(['A']);
    expect(poller.snapshot(14).news.devweb).toHaveLength(2);
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual(['A']);
    await poller.refreshAll();
    expect(poller.snapshot(14).feedErrors).toEqual([]);
  });

  it('sorts by date desc with missing dates last, merging sources, limited to perCategory', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) =>
      xmlRes(String(url) === feedA.url ? fx('hostile.xml') : fx('rss.xml')));
    const poller = new FeedPoller(db, [feedA, feedB], fetchFn as unknown as typeof fetch);
    await poller.refreshAll();
    const titles = poller.snapshot(14).news.devweb.map((i) => i.title);
    expect(titles.slice(0, 3)).toEqual([expect.stringContaining('Tom'), 'Premier article', 'Second article']);
    expect(titles.slice(3).sort()).toEqual(['Bad date', 'No date']);
    expect(poller.snapshot(2).news.devweb).toHaveLength(2);
  });

  it('shows the Google News publisher as source', async () => {
    const feed: FeedConfig = { category: 'badminton', source: 'Google Actualités', url: 'https://g.test/rss' };
    const poller = new FeedPoller(db, [feed], (async () => xmlRes(fx('google.xml'))) as unknown as typeof fetch);
    await poller.refreshAll();
    expect(poller.snapshot(14).news.badminton[0]!.source).toBe('Le Monde');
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

describe('site config', () => {
  it('loads and validates the shipped config files', () => {
    const feeds = loadFeeds();
    expect(feeds.length).toBe(14);
    expect(new Set(feeds.map((f) => f.category))).toEqual(new Set(['badminton', 'devweb', 'cyber']));
    const links = loadLinks();
    expect(links.map((g) => g.title)).toEqual(['Mes sites', 'Admin (VPN)', 'Outils']);
    expect(links[1]!.links.every((l) => l.vpn)).toBe(true);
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
