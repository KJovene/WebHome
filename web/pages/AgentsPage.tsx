import { useMemo } from 'react';
import type { AgentSession, DashboardState } from '../../shared/types';
import { ActivityFeed } from '../components/ActivityFeed';
import { AgentsPanel } from '../components/AgentsPanel';

interface Props {
  state: DashboardState;
  /** Sessions shown right now (working, waiting, or a turn finished less than 60 s ago). */
  shown: AgentSession[];
  now: number;
}

/** The shown sessions as large cards, next to their activity feed. */
export function AgentsPage({ state, shown, now }: Props) {
  const ids = useMemo(() => new Set(shown.map((s) => s.sessionId)), [shown]);

  if (shown.length === 0) {
    return (
      <div className="agents-page" data-empty="true">
        <div className="panel agents-empty" data-accent="green">
          <h2 className="panel-title">agents claude</h2>
          <p className="agents-empty-text">aucun agent en cours</p>
        </div>
      </div>
    );
  }

  return (
    <div className="agents-page">
      <AgentsPanel sessions={shown} now={now} detailed />
      <ActivityFeed events={state.activity} sessionIds={ids} />
    </div>
  );
}
