import type { Db } from '../db.js';
import type { FeedError, NewsCategory, NewsTopic } from '../../shared/types.js';
import { buildTopics, pickUne, type StoredItem } from './importance.js';
import { parseFeed } from './parse.js';
import { extractOgImage } from '../media/ogImage.js';
import { SafeFetchError, safeFetch, type SafeFetch } from '../media/safeFetch.js';

export interface FeedConfig { category: NewsCategory; source: string; url: string }
type News = Record<NewsCategory, NewsTopic[]>;

const TIMEOUT_MS = 10_000;
const MAX_BODY = 5_000_000;
const KEEP_PER_SOURCE = 50;
/** Article pages read per refresh cycle to find an og:image (spec §7). */
const DISCOVER_PER_CYCLE = 15;
const PAGE_MAX_BYTES = 1_000_000;
const PAGE_TIMEOUT_MS = 5_000;
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const CATEGORIES: NewsCategory[] = ['devweb', 'cyber'];
/** Titles served per column: the veille page shows them all, the overview its first 8 or 14. */
export const NEWS_PER_CATEGORY = 30;

interface MetaRow { etag: string | null; last_modified: string | null }
interface ItemRow { feed_url: string; id: string; category: NewsCategory; source: string; title: string; link: string;
  published_at: number | null; fetched_at: number; summary: string | null; image_url: string | null; points: number | null }

/** Reads at most MAX_BODY bytes; rejects early on Content-Length and cancels the stream once over the cap. */
async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > MAX_BODY) {
    await res.body?.cancel().catch(() => {});
    throw new Error('Feed too large');
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY) {
      await reader.cancel().catch(() => {});
      throw new Error('Feed too large');
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export class FeedPoller {
  /** Configured feed URLs as a JSON array, for `json_each` in queries. */
  private readonly configured: string;

  constructor(
    private readonly db: Db,
    private readonly feeds: FeedConfig[],
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    /** Fetcher for article pages (image discovery); SSRF-safe by default. */
    private readonly pageFetch: SafeFetch = safeFetch,
  ) {
    this.configured = JSON.stringify([...new Set(feeds.map((f) => f.url))]);
    this.reconcile();
  }

  /**
   * Boot-time cleanup after config/feeds.json changed: items (and conditional-request state, or a
   * re-added feed would get a 304 and stay empty) of removed feeds go; a feed moved to another
   * column takes its items with it.
   */
  private reconcile(): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM feed_items WHERE feed_url NOT IN (SELECT value FROM json_each(?))').run(this.configured);
      this.db.prepare('DELETE FROM feed_meta WHERE url NOT IN (SELECT value FROM json_each(?))').run(this.configured);
      // A URL listed twice keeps the last column, as the refresh upsert does.
      const move = this.db.prepare('UPDATE feed_items SET category = ? WHERE feed_url = ? AND category <> ?');
      for (const f of this.feeds) move.run(f.category, f.url, f.category);
    })();
  }

  /** Feeds, then article-page image discovery. Never throws. */
  async refreshAll(): Promise<void> {
    await this.refreshSources();
    await this.discoverImages();
  }

  /** Every feed, sequentially; never throws, a failing feed only records its error. */
  async refreshSources(): Promise<void> {
    for (const feed of this.feeds) {
      try {
        await this.refresh(feed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        try {
          this.setError(feed.url, msg);
        } catch (dbErr) {
          console.error('[feeds:db]', dbErr);
        }
        console.error(`[feeds] ${feed.source}: ${msg}`);
      }
    }
  }

  /**
   * Looks for the preview image (og:image…) of the newest items that have none, one article page at
   * a time. Each item is checked once, whatever the outcome. Never throws.
   */
  async discoverImages(limit = DISCOVER_PER_CYCLE): Promise<void> {
    let rows: { id: string; link: string }[];
    let mark: { run(image: string | null, id: string): unknown };
    try {
      // One id is one link (sha1): a link listed by two feeds is fetched once and marked in both.
      rows = this.db.prepare(
        // Dates are clamped to the fetch time so future-dated items cannot take every slot.
        `SELECT id, link, MAX(MIN(COALESCE(published_at, fetched_at), fetched_at)) AS t FROM feed_items
         WHERE image_url IS NULL AND image_checked = 0 AND feed_url IN (SELECT value FROM json_each(?))
         GROUP BY id ORDER BY t DESC, id LIMIT ?`,
      ).all(this.configured, limit) as { id: string; link: string }[];
      mark = this.db.prepare('UPDATE feed_items SET image_url = COALESCE(image_url, ?), image_checked = 1 WHERE id = ?');
    } catch (err) {
      console.error('[media:discover:db]', err instanceof Error ? err.message : err);
      return;
    }
    for (const { id, link } of rows) {
      let image: string | null = null;
      try {
        const res = await this.pageFetch(link, {
          maxBytes: PAGE_MAX_BYTES, timeoutMs: PAGE_TIMEOUT_MS, accept: 'text/html, application/xhtml+xml;q=0.9',
        });
        const type = (res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
        if (HTML_TYPES.has(type)) image = extractOgImage(res.body.toString('utf8'), res.finalUrl);
      } catch (err) {
        const why = err instanceof SafeFetchError ? err.code : err instanceof Error ? err.message.slice(0, 200) : 'error';
        console.error(`[media:discover] ${id}: ${why}`);
      }
      try {
        mark.run(image, id);
      } catch (err) {
        console.error('[media:discover:db]', err instanceof Error ? err.message : err);
      }
    }
  }

  private async refresh(feed: FeedConfig): Promise<void> {
    const meta = this.db.prepare('SELECT etag, last_modified FROM feed_meta WHERE url = ?').get(feed.url) as MetaRow | undefined;
    const headers: Record<string, string> = {
      'User-Agent': 'WebHome/1.0 (+feed reader)',
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
    };
    if (meta?.etag) headers['If-None-Match'] = meta.etag;
    if (meta?.last_modified) headers['If-Modified-Since'] = meta.last_modified;

    const res = await this.fetchFn(feed.url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
    if (res.status === 304) {
      this.db.prepare('INSERT INTO feed_meta (url, last_error) VALUES (?, NULL) ON CONFLICT(url) DO UPDATE SET last_error = NULL').run(feed.url);
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await readCapped(res);
    const items = parseFeed(body, feed.category, feed.source);

    const fetchedAt = this.now();
    // A date in the future (skewed feed clock) is clamped to the fetch time, and stays at the first
    // clamped value on later refreshes: otherwise it would read « nouveau » and sort first until then.
    const upsert = this.db.prepare(
      `INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at, summary, image_url, points, comments)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(feed_url, id) DO UPDATE SET category = excluded.category, source = excluded.source, title = excluded.title,
         published_at = CASE WHEN ? THEN COALESCE(MIN(feed_items.published_at, excluded.published_at), excluded.published_at)
                             ELSE excluded.published_at END,
         fetched_at = excluded.fetched_at,
         summary = excluded.summary,
         image_url = COALESCE(excluded.image_url, feed_items.image_url),
         points = excluded.points, comments = excluded.comments`,
    );
    const prune = this.db.prepare(
      `DELETE FROM feed_items WHERE feed_url = ? AND id NOT IN (
         SELECT id FROM feed_items WHERE feed_url = ? ORDER BY published_at IS NULL, published_at DESC, fetched_at DESC LIMIT ?)`,
    );
    this.db.transaction(() => {
      for (const i of items) {
        const future = i.publishedAt !== null && i.publishedAt > fetchedAt;
        upsert.run(feed.url, i.id, i.category, i.source, i.title, i.link, future ? fetchedAt : i.publishedAt, fetchedAt, i.summary, i.imageUrl, i.points, i.comments, future ? 1 : 0);
      }
      prune.run(feed.url, feed.url, KEEP_PER_SOURCE);
      this.db.prepare(
        `INSERT INTO feed_meta (url, etag, last_modified, last_error) VALUES (?, ?, ?, NULL)
         ON CONFLICT(url) DO UPDATE SET etag = excluded.etag, last_modified = excluded.last_modified, last_error = NULL`,
      ).run(feed.url, res.headers.get('etag'), res.headers.get('last-modified'));
    })();
  }

  private setError(url: string, msg: string): void {
    this.db.prepare('INSERT INTO feed_meta (url, last_error) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET last_error = excluded.last_error').run(url, msg.slice(0, 500));
  }

  /**
   * Topics per category (grouped, tagged, scored, newest first) and the une ids. The une is picked on
   * every stored topic, then each column is cut to `perCategory`; a une topic the cut dropped is put
   * back, so every id of `une` is always in its category list.
   */
  snapshot(perCategory = NEWS_PER_CATEGORY): { news: News; une: string[]; feedErrors: FeedError[] } {
    const rows = this.db.prepare(
      `SELECT feed_url, id, category, source, title, link, published_at, fetched_at, summary, image_url, points FROM feed_items
       WHERE feed_url IN (SELECT value FROM json_each(?))
       ORDER BY published_at IS NULL, published_at DESC, fetched_at DESC, feed_url, id`,
    ).all(this.configured) as ItemRow[];
    // One id is one link: a link listed by two feeds of a column is a single item (topic ids stay unique).
    const seen = new Set<string>();
    const items: StoredItem[] = [];
    for (const r of rows) {
      const key = `${r.category}\n${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: r.id, feedUrl: r.feed_url, category: r.category, source: r.source, title: r.title, link: r.link,
        summary: r.summary, imageUrl: r.image_url, points: r.points, publishedAt: r.published_at, fetchedAt: r.fetched_at });
    }
    const topics = buildTopics(items, this.now());
    const une = pickUne(topics);
    const keep = new Set(une);
    const news: News = { devweb: [], cyber: [] };
    for (const cat of CATEGORIES) {
      const all = topics[cat];
      const cut = all.slice(0, perCategory);
      const inCut = new Set(cut.map((t) => t.id));
      const rescued = all.slice(perCategory).filter((t) => keep.has(t.id) && !inCut.has(t.id));
      news[cat] = rescued.length > 0
        ? [...cut, ...rescued].sort((a, b) => b.publishedAt - a.publishedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        : cut;
    }
    const errored = new Set(
      (this.db.prepare('SELECT url FROM feed_meta WHERE last_error IS NOT NULL').all() as { url: string }[]).map((r) => r.url),
    );
    // In config order; a source name listed twice in one column is reported once.
    const feedErrors: FeedError[] = [];
    for (const f of this.feeds) {
      if (!errored.has(f.url)) continue;
      if (feedErrors.some((e) => e.source === f.source && e.category === f.category)) continue;
      feedErrors.push({ source: f.source, category: f.category });
    }
    return { news, une, feedErrors };
  }
}
