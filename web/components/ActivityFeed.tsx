import { useRef } from 'react';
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

/** Latest first; lines that arrive after the first render fade in. */
export function ActivityFeed({ events }: { events: AgentEvent[] }) {
  // Ids already on screen at mount do not animate: only genuinely new lines do.
  const initial = useRef<Set<number> | null>(null);
  initial.current ??= new Set(events.map((e) => e.id));

  return (
    <div className="panel" data-accent="blue">
      <h2 className="panel-title">fil d'activité</h2>
      <ol className="feed">
        {events.map((e) => {
          const line = describeEvent(e);
          if (!line) return null;
          return (
            <li key={e.id} className={initial.current!.has(e.id) ? 'feed-line' : 'feed-line is-new'} data-kind={line.kind}>
              <time className="feed-time" dateTime={new Date(e.ts).toISOString()}>{formatClock(new Date(e.ts), false)}</time>
              <span className="feed-project">{e.project}</span>
              <span className="feed-what">{line.what}</span>
              {line.detail && <span className="feed-detail" title={line.detail}>{line.detail}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
