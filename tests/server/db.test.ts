import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { FeedPoller } from '../../server/feeds/poller.js';

describe('openDb', () => {
  it('rebuilds a feed_items table created before feed_url existed', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'old.db');
    const old = new Database(file);
    old.exec('CREATE TABLE feed_items (id TEXT PRIMARY KEY, category TEXT, source TEXT, title TEXT, link TEXT, published_at INTEGER, fetched_at INTEGER)');
    old.close();
    const db = openDb(file);
    const cols = (db.prepare("SELECT name FROM pragma_table_info('feed_items')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('feed_url');
    db.close();
  });

  it('adds the richer-item columns to an existing table without losing rows', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'mid.db');
    const old = new Database(file);
    old.exec('CREATE TABLE feed_items (feed_url TEXT NOT NULL, id TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL, link TEXT NOT NULL, published_at INTEGER, fetched_at INTEGER NOT NULL, PRIMARY KEY (feed_url, id))');
    old.exec("INSERT INTO feed_items VALUES ('u', 'i1', 'devweb', 'S', 'T', 'https://e.com', 1, 2)");
    old.close();
    const db = openDb(file);
    const cols = (db.prepare("SELECT name FROM pragma_table_info('feed_items')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['summary', 'image_url', 'points', 'comments', 'image_checked']));
    expect(db.prepare('SELECT title, image_checked, summary FROM feed_items').get()).toEqual({ title: 'T', image_checked: 0, summary: null });
    db.close();
  });

  it('forgets the conditional-request state when it adds the columns, so the next refresh is a full GET that fills them', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'upgrade.db');
    const old = new Database(file);
    old.exec('CREATE TABLE feed_items (feed_url TEXT NOT NULL, id TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL, link TEXT NOT NULL, published_at INTEGER, fetched_at INTEGER NOT NULL, PRIMARY KEY (feed_url, id))');
    old.exec('CREATE TABLE feed_meta (url TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, last_error TEXT)');
    old.exec("INSERT INTO feed_meta VALUES ('https://a.test/feed', '\"v1\"', 'Wed, 16 Dec 2026 10:00:00 GMT', NULL)");
    old.close();

    const db = openDb(file);
    expect(db.prepare('SELECT etag, last_modified FROM feed_meta').get()).toEqual({ etag: null, last_modified: null });

    const calls: RequestInit[] = [];
    const xml = '<rss version="2.0"><channel><item><title>Un titre</title><link>https://a.test/1</link><description>Un chapeau</description></item></channel></rss>';
    const fetchFn = async (_u: unknown, init?: RequestInit): Promise<Response> => { calls.push(init!); return new Response(xml, { status: 200 }); };
    const poller = new FeedPoller(db, [{ category: 'devweb', source: 'A', url: 'https://a.test/feed' }], fetchFn as unknown as typeof fetch);
    await poller.refreshSources();
    const headers = calls[0]!.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBeUndefined();
    expect(headers['If-Modified-Since']).toBeUndefined();
    expect(poller.snapshot().news.devweb[0]!.summary).toBe('Un chapeau');
    db.close();

    // Reopening an up-to-date database does not clear what a refresh stored since.
    const db2 = openDb(file);
    db2.prepare("UPDATE feed_meta SET etag = '\"v2\"'").run();
    db2.close();
    const db3 = openDb(file);
    expect(db3.prepare('SELECT etag FROM feed_meta').get()).toEqual({ etag: '"v2"' });
    db3.close();
  });
});
