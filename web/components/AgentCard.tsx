import type { AgentSession } from '../../shared/types';
import { durationFr } from '../lib/time';

const STATE_LABEL: Record<AgentSession['status'], string> = {
  working: 'en cours', waiting: 'attend ta réponse', idle: 'tour terminé', ended: 'terminée',
};

const tools = (n: number) => `${n} ${n > 1 ? 'outils' : 'outil'}`;

function ToolLine({ s }: { s: AgentSession }) {
  if (!s.lastTool) return null;
  return (
    <p className="agent-tool" title={s.lastTarget ? `${s.lastTool} · ${s.lastTarget}` : s.lastTool}>
      <span className="agent-tool-name">{s.lastTool}</span>
      {s.lastTarget && <span className="agent-tool-target">{s.lastTarget}</span>}
    </p>
  );
}

interface Props {
  session: AgentSession;
  now: number;
  /** Agents page: the last tool stays visible under the question of a waiting session. */
  detailed?: boolean;
}

/** One Claude Code session: where, what it was asked, what it is doing, for how long. */
export function AgentCard({ session: s, now, detailed = false }: Props) {
  const waiting = s.status === 'waiting';
  return (
    <article className="agent" data-status={s.status} aria-label={`${s.project} : ${STATE_LABEL[s.status]}`}>
      <header className="agent-head">
        <span className="agent-dot" aria-hidden="true" />
        <span className="agent-project">{s.project}</span>
        {s.branch && <span className="agent-branch">{s.branch}</span>}
        {s.status === 'idle' && <span className="agent-state">{STATE_LABEL.idle}</span>}
      </header>

      <p className="agent-task" title={s.task}>{s.task ?? 'session ouverte'}</p>

      {waiting && (
        <div className="agent-wait">
          <p className="agent-wait-label">{STATE_LABEL.waiting}</p>
          {s.waitingMessage && <p className="agent-wait-message" title={s.waitingMessage}>{s.waitingMessage}</p>}
        </div>
      )}
      {(!waiting || detailed) && <ToolLine s={s} />}

      <footer className="agent-meta">
        <span title="durée de la session">{durationFr(now - s.startedAt)}</span>
        <span>{tools(s.toolCount)}</span>
      </footer>
    </article>
  );
}
