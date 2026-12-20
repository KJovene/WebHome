import { useMemo, useRef } from 'react';
import type { AgentSession, DashboardState } from '../../shared/types';
import { ActivityFeed } from '../components/ActivityFeed';
import { AgentsPanel } from '../components/AgentsPanel';
import { LinksBar } from '../components/LinksBar';
import { NEWS_COLUMNS, NewsColumn } from '../components/NewsColumn';

/** Topics per column: fewer while the agents take the top half of the screen (the server sends 30).
 *  The featured first row is twice as tall, so it takes two of the 8 / 14 places of the compact rows. */
const NEWS_LIMIT = { agents: 7, alone: 13 };

interface Props {
  state: DashboardState;
  /** Sessions shown right now (working, waiting, or a turn finished less than 60 s ago). */
  shown: AgentSession[];
  now: number;
}

/** Everything at a glance, in one screen: two layouts, with or without agents. */
export function Overview({ state, shown, now }: Props) {
  const agentsOn = shown.length > 0;
  // While the areas fade out (~300 ms), keep the last cards on screen rather than an empty panel.
  const lastShown = useRef<AgentSession[]>(shown);
  if (agentsOn) lastShown.current = shown;
  const displayed = agentsOn ? shown : lastShown.current;
  const displayedIds = useMemo(() => new Set(displayed.map((s) => s.sessionId)), [displayed]);

  return (
    <div className="dash" data-agents={agentsOn ? 'on' : 'off'}>
      <section className="area area-agents" aria-label="Agents Claude" aria-hidden={agentsOn ? undefined : true} inert={!agentsOn}>
        <AgentsPanel sessions={displayed} now={now} />
      </section>
      <section className="area area-activity" aria-label="Fil d'activité" aria-hidden={agentsOn ? undefined : true} inert={!agentsOn}>
        <ActivityFeed events={state.activity} sessionIds={displayedIds} />
      </section>

      <section className="area area-news" aria-label="Veille">
        {NEWS_COLUMNS.map((category) => (
          <NewsColumn
            key={category}
            category={category}
            layout="overview"
            topics={state.news[category] ?? []}
            errors={state.feedErrors.filter((e) => e.category === category).map((e) => e.source)}
            limit={agentsOn ? NEWS_LIMIT.agents : NEWS_LIMIT.alone}
            now={now}
          />
        ))}
      </section>

      <div className="area area-links">
        <LinksBar groups={state.links} />
      </div>
    </div>
  );
}
