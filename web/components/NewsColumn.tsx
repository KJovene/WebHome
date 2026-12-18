import { useId } from 'react';
import type { FeedItem, NewsCategory } from '../../shared/types';
import { NEWS_NEW_MS, relativeFr } from '../lib/time';

/** Column order, overview and veille page alike. */
export const NEWS_COLUMNS: NewsCategory[] = ['badminton', 'devweb', 'cyber'];

const NEWS_TITLES: Record<NewsCategory, string> = {
  badminton: 'Badminton',
  devweb: 'Dev web',
  cyber: 'Cyber',
};

/** The server already keeps only http(s) links; checked again here before it becomes an href. */
function safeHref(link: string): string | null {
  try {
    const { protocol } = new URL(link);
    return protocol === 'http:' || protocol === 'https:' ? link : null;
  } catch {
    return null;
  }
}

function NewsRow({ item, now }: { item: FeedItem; now: number }) {
  const isNew = item.publishedAt !== null && now - item.publishedAt < NEWS_NEW_MS;
  const href = safeHref(item.link);
  // Titles are untrusted feed text: rendered as React text only, never as HTML.
  const body = (
    <>
      <span className="news-title">
        {isNew && <span className="news-new" role="img" aria-label="nouveau" title="moins de 6 h" />}
        {item.title}
      </span>
      <span className="news-meta">
        <span className="news-source">{item.source}</span>
        {item.publishedAt !== null && (
          <time className="news-age" dateTime={new Date(item.publishedAt).toISOString()}>
            {relativeFr(item.publishedAt, now)}
          </time>
        )}
      </span>
    </>
  );
  return (
    <li className="news-item">
      {href
        ? <a className="news-row" href={href} target="_blank" rel="noopener noreferrer" title={item.title}>{body}</a>
        : <div className="news-row" title={item.title}>{body}</div>}
    </li>
  );
}

interface NewsColumnProps {
  category: NewsCategory;
  /** Newest first, as served. */
  items: FeedItem[];
  /** Names of this column's sources whose last refresh failed. */
  errors: string[];
  limit: number;
  now: number;
}

/** One news column: the latest titles of its sources, mixed by date. */
export function NewsColumn({ category, items, errors, limit, now }: NewsColumnProps) {
  const titleId = useId();
  const shown = items.slice(0, limit);
  const errorText = `Sources en erreur : ${errors.join(', ')}`;
  return (
    <section className="panel news" data-category={category} aria-labelledby={titleId}>
      <h2 className="panel-title" id={titleId}>
        {NEWS_TITLES[category]}
        {errors.length > 0 && (
          <span className="news-warn" role="img" aria-label={errorText} title={errorText} tabIndex={0}>⚠</span>
        )}
      </h2>
      {shown.length > 0 ? (
        <ol className="news-list">
          {shown.map((item) => <NewsRow key={item.id} item={item} now={now} />)}
        </ol>
      ) : (
        <p className="news-empty">Aucun article pour le moment.</p>
      )}
    </section>
  );
}
