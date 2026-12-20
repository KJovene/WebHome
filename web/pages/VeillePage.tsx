import { useId, useMemo } from 'react';
import type { DashboardState, NewsTopic } from '../../shared/types';
import { NEWS_COLUMNS, NewsColumn } from '../components/NewsColumn';
import { UneCard } from '../components/UneCard';

/** Everything the server keeps per column. */
const VEILLE_LIMIT = 30;

/** The day's logbook: « À la une » on top (absent when nothing stands out), then the two columns. */
export function VeillePage({ state, now }: { state: DashboardState; now: number }) {
  const uneId = useId();
  const une = useMemo(() => {
    const byId = new Map<string, NewsTopic>();
    for (const category of NEWS_COLUMNS) for (const t of state.news[category] ?? []) byId.set(t.id, t);
    return state.une.map((id) => byId.get(id)).filter((t): t is NewsTopic => t !== undefined);
  }, [state.news, state.une]);
  const onUne = new Set(une.map((t) => t.id));

  return (
    <div className="veille-page">
      {une.length > 0 && (
        <section className="panel une" aria-labelledby={uneId}>
          <h2 className="panel-title" id={uneId}>À la une</h2>
          <div className="une-grid" data-count={une.length}>
            {une.map((t, i) => <UneCard key={t.id} topic={t} now={now} lead={i === 0} />)}
          </div>
        </section>
      )}
      <div className="veille-columns">
        {NEWS_COLUMNS.map((category) => (
          <NewsColumn
            key={category}
            category={category}
            layout="logbook"
            // A une topic is not repeated in its column.
            topics={(state.news[category] ?? []).filter((t) => !onUne.has(t.id))}
            errors={state.feedErrors.filter((e) => e.category === category).map((e) => e.source)}
            limit={VEILLE_LIMIT}
            now={now}
          />
        ))}
      </div>
    </div>
  );
}
