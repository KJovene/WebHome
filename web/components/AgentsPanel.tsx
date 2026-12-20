import type { AgentSession } from '../../shared/types';
import { AgentCard } from './AgentCard';

/** "● 2 en cours", "◐ 1 attend", or "○ 1 terminé" while only finished turns linger. */
export function AgentsSummary({ sessions }: { sessions: AgentSession[] }) {
  const count = (status: AgentSession['status']) => sessions.filter((s) => s.status === status).length;
  const working = count('working');
  const waiting = count('waiting');
  const idle = count('idle');
  return (
    <span className="agents-summary">
      {working > 0 && <span className="sum" data-status="working">● {working} en cours</span>}
      {waiting > 0 && <span className="sum" data-status="waiting">◐ {waiting} {waiting > 1 ? 'attendent' : 'attend'}</span>}
      {working === 0 && waiting === 0 && idle > 0 && (
        <span className="sum" data-status="idle">○ {idle} {idle > 1 ? 'terminés' : 'terminé'}</span>
      )}
    </span>
  );
}

/** Cards of the sessions shown, oldest first so they keep their place as events arrive. */
export function AgentsPanel({ sessions, now, detailed = false }: { sessions: AgentSession[]; now: number; detailed?: boolean }) {
  const ordered = [...sessions].sort((a, b) => a.startedAt - b.startedAt || a.sessionId.localeCompare(b.sessionId));
  return (
    <div className="panel" data-accent="green">
      <h2 className="panel-title">
        agents claude
        <span className="panel-title-aside"><AgentsSummary sessions={sessions} /></span>
      </h2>
      <div className="agents-grid">
        {ordered.map((s) => <AgentCard key={s.sessionId} session={s} now={now} detailed={detailed} />)}
      </div>
    </div>
  );
}
