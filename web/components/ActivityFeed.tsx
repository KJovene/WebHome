import { useEffect, useMemo, useRef } from 'react';
import type { AgentEvent } from '../../shared/types';
import { WAITING_TYPES } from '../../shared/agents';
import { formatClock } from '../lib/time';

type Kind = 'tool' | 'prompt' | 'waiting' | 'stop' | 'session';
interface Line { kind: Kind; what: string; detail?: string }

const NOTIFICATION_LABEL: Record<string, string> = {
  permission_prompt: 'autorisation',
  elicitation_dialog: 'question',
  elicitation_url_dialog: 'question',
  agent_needs_input: 'question',
};

/**
 * What an event means, in French; null for events that would only repeat another line:
 * PostToolUse follows its PreToolUse, and idle_prompt is a reminder after a Stop.
 */
export function describeEvent(e: AgentEvent): Line | null {
  switch (e.event) {
    case 'PreToolUse':
      return { kind: 'tool', what: e.tool ?? 'outil', ...(e.target && { detail: e.target }) };
    case 'PostToolUse':
      return null;
    case 'UserPromptSubmit':
      return { kind: 'prompt', what: 'demande', ...(e.prompt && { detail: e.prompt.split('\n')[0]!.trim() }) };
    case 'Notification':
      if (e.notificationType && WAITING_TYPES.includes(e.notificationType)) {
        return { kind: 'waiting', what: NOTIFICATION_LABEL[e.notificationType] ?? 'attend', ...(e.message && { detail: e.message }) };
      }
      return null;
    case 'Stop':
      return { kind: 'stop', what: 'tour terminé' };
    case 'SubagentStop':
      return { kind: 'stop', what: 'sous-agent terminé' };
    case 'SessionStart':
      return { kind: 'session', what: 'session ouverte' };
    case 'SessionEnd':
      return { kind: 'session', what: 'session fermée' };
  }
}

/** The spec's window: the last 50 lines on screen, whatever was hidden in between. */
export const VISIBLE_LINES = 50;

/** Ids met before; past this size the set is rebuilt from the current buffer. */
const SEEN_MAX = 1000;
/** Longer than the fade-in, so clearing the "new" marks never cuts an animation short. */
const FRESH_MS = 1000;

/**
 * Remembers every event id it has been given (shown or not) and marks the ids met after the first
 * render as fresh. Only fresh lines fade in: a session coming back or a re-fetched snapshot does
 * not replay old lines.
 */
function useFreshIds(events: AgentEvent[]): ReadonlySet<number> {
  const seen = useRef<Set<number> | null>(null);
  const fresh = useRef(new Set<number>());
  if (!seen.current) {
    seen.current = new Set(events.map((e) => e.id));
  } else {
    for (const e of events) {
      if (!seen.current.has(e.id)) { seen.current.add(e.id); fresh.current.add(e.id); }
    }
    // Older ids never come back once they left the buffer.
    if (seen.current.size > SEEN_MAX) seen.current = new Set(events.map((e) => e.id));
  }
  useEffect(() => {
    const timer = setTimeout(() => fresh.current.clear(), FRESH_MS);
    return () => clearTimeout(timer);
  });
  return fresh.current;
}

/**
 * Latest first: the last 50 visible lines of the shown sessions. `events` is the whole buffer, so
 * events of sessions not shown are known (and will not fade in if their session shows up again).
 */
export function ActivityFeed({ events, sessionIds }: { events: AgentEvent[]; sessionIds: ReadonlySet<string> }) {
  const fresh = useFreshIds(events);
  const lines = useMemo(() => {
    const out: { e: AgentEvent; line: Line }[] = [];
    for (const e of events) {
      if (out.length >= VISIBLE_LINES) break;
      const line = sessionIds.has(e.sessionId) ? describeEvent(e) : null;
      if (line) out.push({ e, line });
    }
    return out;
  }, [events, sessionIds]);

  return (
    <div className="panel" data-accent="blue">
      <h2 className="panel-title">fil d'activité</h2>
      <ol className="feed">
        {lines.map(({ e, line }) => (
          <li key={e.id} className={fresh.has(e.id) ? 'feed-line is-new' : 'feed-line'} data-kind={line.kind}>
            <time className="feed-time" dateTime={new Date(e.ts).toISOString()}>{formatClock(new Date(e.ts), false)}</time>
            <span className="feed-project">{e.project}</span>
            <span className="feed-what">{line.what}</span>
            {line.detail && <span className="feed-detail" title={line.detail}>{line.detail}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
