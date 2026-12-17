import { randomBytes } from 'node:crypto';
import type { Db } from '../db.js';

export const SLIDING_MS = 30 * 86_400_000;
export const SHARED_MS = 12 * 3_600_000;

export class SessionStore {
  constructor(private db: Db, private now: () => number = Date.now) {}

  create(shared: boolean): { id: string; expiresAt: number } {
    const id = randomBytes(32).toString('base64url');
    const now = this.now();
    const expiresAt = now + (shared ? SHARED_MS : SLIDING_MS);
    this.db
      .prepare('INSERT INTO sessions (id, expires_at, shared, created_at) VALUES (?, ?, ?, ?)')
      .run(id, expiresAt, shared ? 1 : 0, now);
    return { id, expiresAt };
  }

  /** True if the session exists and is unexpired; non-shared sessions slide 30 d from now. */
  validate(id: string): boolean {
    const row = this.db.prepare('SELECT expires_at, shared FROM sessions WHERE id = ?').get(id) as
      | { expires_at: number; shared: number }
      | undefined;
    if (!row) return false;
    const now = this.now();
    if (row.expires_at <= now) return false;
    if (!row.shared) {
      this.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(now + SLIDING_MS, id);
    }
    return true;
  }

  isShared(id: string): boolean {
    const row = this.db.prepare('SELECT shared FROM sessions WHERE id = ?').get(id) as
      | { shared: number }
      | undefined;
    return row?.shared === 1;
  }

  revoke(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  revokeAll(): void {
    this.db.prepare('DELETE FROM sessions').run();
  }

  purgeExpired(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(this.now());
  }
}
