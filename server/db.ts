import Database from 'better-sqlite3';

export type Db = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, -- sha256(session id) in hex; the raw id is only in the signed cookie
  expires_at INTEGER NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  event TEXT NOT NULL,
  ts INTEGER NOT NULL,
  payload TEXT NOT NULL,
  tool_use_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, ts);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_dedupe
  ON events(session_id, event, tool_use_id) WHERE tool_use_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS feed_items (
  feed_url TEXT NOT NULL,
  id TEXT NOT NULL,
  category TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  link TEXT NOT NULL,
  published_at INTEGER,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (feed_url, id)
);
CREATE INDEX IF NOT EXISTS idx_feed_items_feed ON feed_items(feed_url, published_at);
CREATE INDEX IF NOT EXISTS idx_feed_items_category ON feed_items(category);
CREATE TABLE IF NOT EXISTS feed_meta (
  url TEXT PRIMARY KEY,
  etag TEXT,
  last_modified TEXT,
  last_error TEXT
);
`;

export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  // feed_items is a cache: a table from before feed_url existed is simply rebuilt.
  const cols = db.prepare("SELECT name FROM pragma_table_info('feed_items')").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === 'feed_url')) db.exec('DROP TABLE feed_items');
  db.exec(SCHEMA);
  return db;
}
