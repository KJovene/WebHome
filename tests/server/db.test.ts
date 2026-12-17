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
});
