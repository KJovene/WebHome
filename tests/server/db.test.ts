import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';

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
});
