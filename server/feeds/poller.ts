import type { Db } from '../db.js';
import type { FeedError, FeedItem, NewsCategory } from '../../shared/types.js';
import { parseFeed } from './parse.js';

export interface FeedConfig { category: NewsCategory; source: string; url: string }
type News = Record<NewsCategory, FeedItem[]>;

const TIMEOUT_MS = 10_000;
const MAX_BODY = 5_000_000;
const KEEP_PER_SOURCE = 50;
const CATEGORIES: NewsCategory[] = ['badminton', 'devweb', 'cyber'];

interface MetaRow { etag: string | null; last_modified: string | null }
interface ItemRow { id: string; category: NewsCategory; source: string; title: string; link: string; published_at: number | null }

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
  constructor(
    private readonly db: Db,
    private readonly feeds: FeedConfig[],
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** Sequential; never throws, a failing feed only records its error. */
  async refreshAll(): Promise<void> {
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
    const upsert = this.db.prepare(
      `INSERT INTO feed_items (feed_url, id, category, source, title, link, published_at, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(feed_url, id) DO UPDATE SET category = excluded.category, source = excluded.source, title = excluded.title,
         published_at = excluded.published_at, fetched_at = excluded.fetched_at`,
    );
    const prune = this.db.prepare(
      `DELETE FROM feed_items WHERE feed_url = ? AND id NOT IN (
         SELECT id FROM feed_items WHERE feed_url = ? ORDER BY published_at IS NULL, published_at DESC, fetched_at DESC LIMIT ?)`,
    );
    this.db.transaction(() => {
      for (const i of items) upsert.run(feed.url, i.id, i.category, i.source, i.title, i.link, i.publishedAt, fetchedAt);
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

  snapshot(perCategory: number): { news: News; feedErrors: FeedError[] } {
    const news: News = { badminton: [], devweb: [], cyber: [] };
    const select = this.db.prepare(
      'SELECT id, category, source, title, link, published_at FROM feed_items WHERE category = ? ORDER BY published_at IS NULL, published_at DESC, fetched_at DESC, id',
    );
    for (const cat of CATEGORIES) {
      // The same article can come from several feeds of a category: keep the first (newest) occurrence.
      const seen = new Set<string>();
      for (const r of select.all(cat) as ItemRow[]) {
        if (seen.has(r.link)) continue;
        seen.add(r.link);
        news[cat].push({ id: r.id, category: r.category, source: r.source, title: r.title, link: r.link, publishedAt: r.published_at });
        if (news[cat].length >= perCategory) break;
      }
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
    return { news, feedErrors };
  }
}
