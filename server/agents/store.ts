import type { Db } from '../db.js';
import type { AgentEvent } from '../../shared/types.js';

interface Row { id: number; session_id: string; event: AgentEvent['event']; ts: number; payload: string; tool_use_id: string | null }

const toEvent = (r: Row): AgentEvent => ({
  id: r.id,
  sessionId: r.session_id,
  event: r.event,
  ts: r.ts,
  ...(r.tool_use_id !== null && { toolUseId: r.tool_use_id }),
  ...(JSON.parse(r.payload) as Pick<AgentEvent, 'project' | 'cwd'>),
});

export class EventStore {
  constructor(private db: Db) {}

  /** Returns the stored event, or null when (session, event, tool_use_id) already exists. */
  insert(e: Omit<AgentEvent, 'id'>): AgentEvent | null {
    const { sessionId, event, ts, toolUseId, ...rest } = e;
    const info = this.db
      .prepare(
        `INSERT INTO events (session_id, event, ts, payload, tool_use_id) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .run(sessionId, event, ts, JSON.stringify(rest), toolUseId ?? null);
    if (info.changes === 0) return null;
    return { id: Number(info.lastInsertRowid), ...e };
  }

  /** Events with ts >= the given timestamp, oldest first. */
  since(ts: number): AgentEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE ts >= ? ORDER BY id')
      .all(ts) as Row[];
    return rows.map(toEvent);
  }

  /** All stored events of every session that has an event with ts >= now - activeWindowMs. */
  forActiveSessions(now: number, activeWindowMs = 2 * 3_600_000): AgentEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM events WHERE session_id IN
           (SELECT DISTINCT session_id FROM events WHERE ts >= ?) ORDER BY id`,
      )
      .all(now - activeWindowMs) as Row[];
    return rows.map(toEvent);
  }

  /** Deletes events whose ts is older than `ms` ago; returns the number deleted. */
  purgeOlderThan(ms: number): number {
    return this.db.prepare('DELETE FROM events WHERE ts < ?').run(Date.now() - ms).changes;
  }
}
