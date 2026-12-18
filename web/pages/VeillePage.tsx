import type { DashboardState } from '../../shared/types';
import { NEWS_COLUMNS, NewsColumn } from '../components/NewsColumn';

/** Everything the server keeps per column. */
const VEILLE_LIMIT = 30;

/** The three news columns at full height; each scrolls inside its panel. */
export function VeillePage({ state, now }: { state: DashboardState; now: number }) {
  return (
    <div className="veille-page">
      {NEWS_COLUMNS.map((category) => (
        <NewsColumn
          key={category}
          category={category}
          items={state.news[category] ?? []}
          errors={state.feedErrors.filter((e) => e.category === category).map((e) => e.source)}
          limit={VEILLE_LIMIT}
          now={now}
        />
      ))}
    </div>
  );
}
