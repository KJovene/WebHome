import { useId, type ReactNode } from 'react';
import type { NewsCategory, NewsTopic } from '../../shared/types';
import { dayBucket, type DayBucket } from '../lib/days';
import { TopicRow } from './TopicRow';

/** Column order, overview and veille page alike. */
export const NEWS_COLUMNS: NewsCategory[] = ['devweb', 'cyber'];

const NEWS_TITLES: Record<NewsCategory, string> = {
  devweb: 'Dev web',
  cyber: 'Cyber',
};

const DAY_TITLES: Record<DayBucket, string> = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  older: 'Plus ancien',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The overview's first row: the best-scored topic of the last 24 h (the newest among equals), else the
 * newest topic; then the others, still newest first.
 */
export function featuredFirst(topics: NewsTopic[], now: number): NewsTopic[] {
  let best: NewsTopic | undefined;
  for (const t of topics) {
    if (now - t.publishedAt < DAY_MS && (!best || t.score > best.score)) best = t;
  }
  if (!best) return topics;
  return [best, ...topics.filter((t) => t !== best)];
}

/** Consecutive runs of the same Paris day, in the order given (newest first). */
function byDay(topics: NewsTopic[], now: number): { day: DayBucket; topics: NewsTopic[] }[] {
  const groups: { day: DayBucket; topics: NewsTopic[] }[] = [];
  for (const t of topics) {
    const day = dayBucket(t.publishedAt, now);
    const last = groups.at(-1);
    if (last?.day === day) last.topics.push(t);
    else groups.push({ day, topics: [t] });
  }
  return groups;
}

function DayGroup({ day, topics, now }: { day: DayBucket; topics: NewsTopic[]; now: number }) {
  const id = useId();
  return (
    <section className="news-day" aria-labelledby={id}>
      <h3 className="news-day-title" id={id}>{DAY_TITLES[day]}</h3>
      <ol className="news-list">
        {topics.map((t) => <TopicRow key={t.id} topic={t} now={now} variant="full" />)}
      </ol>
    </section>
  );
}

interface NewsColumnProps {
  category: NewsCategory;
  /** Newest first, as served. */
  topics: NewsTopic[];
  /** Names of this column's sources whose last refresh failed. */
  errors: string[];
  /** overview: a featured first row then compact rows · logbook: full rows under day headings. */
  layout: 'overview' | 'logbook';
  limit: number;
  now: number;
}

/** One news column: the stories of its sources, mixed by date. */
export function NewsColumn({ category, topics, errors, layout, limit, now }: NewsColumnProps) {
  const titleId = useId();
  const errorText = `Sources en erreur : ${errors.join(', ')}`;

  let body: ReactNode;
  if (topics.length === 0) {
    body = <p className="news-empty">Aucun article pour le moment.</p>;
  } else if (layout === 'overview') {
    const shown = featuredFirst(topics, now).slice(0, limit);
    body = (
      <ol className="news-list news-scroll">
        {shown.map((t, i) => <TopicRow key={t.id} topic={t} now={now} variant={i === 0 ? 'featured' : 'compact'} />)}
      </ol>
    );
  } else {
    body = (
      <div className="news-scroll">
        {byDay(topics.slice(0, limit), now).map((g, i) => <DayGroup key={`${g.day}-${i}`} day={g.day} topics={g.topics} now={now} />)}
      </div>
    );
  }

  return (
    <section className="panel news" data-category={category} data-layout={layout} aria-labelledby={titleId}>
      <h2 className="panel-title" id={titleId}>
        {NEWS_TITLES[category]}
        {errors.length > 0 && (
          <span className="news-warn" role="img" aria-label={errorText} title={errorText} tabIndex={0}>⚠</span>
        )}
      </h2>
      {body}
    </section>
  );
}
