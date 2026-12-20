import type { NewsTopic } from '../../shared/types';
import { NEWS_NEW_MS, relativeFr } from '../lib/time';
import { NewsTags } from './NewsTags';
import { NewsThumb } from './NewsThumb';

/** The server already keeps only http(s) links; checked again here before it becomes an href. */
export function safeHref(link: string): string | null {
  try {
    const { protocol } = new URL(link);
    return protocol === 'http:' || protocol === 'https:' ? link : null;
  } catch {
    return null;
  }
}

/**
 * The title, as the one link of its row or card (a stretched link: the whole block is clickable, with
 * nothing nested). Feed text is untrusted: rendered as React text only, never as HTML.
 */
export function TopicTitle({ topic, className, hint }: { topic: NewsTopic; className: string; hint?: boolean }) {
  const href = safeHref(topic.link);
  const title = hint ? topic.title : undefined;
  return href
    ? <a className={`${className} topic-link`} href={href} target="_blank" rel="noopener noreferrer" title={title}>{topic.title}</a>
    : <span className={className} title={title}>{topic.title}</span>;
}

/** « BleepingComputer (+2) · il y a 2 h » — the other outlets of a grouped story as a tooltip. */
export function TopicMeta({ topic, now }: { topic: NewsTopic; now: number }) {
  const others = topic.otherSources;
  return (
    <span className="topic-meta">
      <span className="topic-source">{topic.source}</span>
      {others.length > 0 && <span className="topic-others" title={others.join(', ')}>(+{others.length})</span>}
      <time className="topic-age" dateTime={new Date(topic.publishedAt).toISOString()}>
        {relativeFr(topic.publishedAt, now)}
      </time>
    </span>
  );
}

/** Colour of an important topic's liseré: its strongest tag, else the column's. */
function markOf(topic: NewsTopic): 'red' | 'orange' | 'category' | undefined {
  if (!topic.important) return undefined;
  if (topic.tags.some((t) => t.tone === 'red')) return 'red';
  if (topic.tags.some((t) => t.tone === 'orange')) return 'orange';
  return 'category';
}

export type TopicVariant = 'compact' | 'full' | 'featured';

interface Props {
  topic: NewsTopic;
  now: number;
  /** compact: one line + meta (overview) · featured: thumbnail, two-line title, tags (overview's first) ·
   *  full: thumbnail, title, summary (veille page). */
  variant: TopicVariant;
}

export function TopicRow({ topic, now, variant }: Props) {
  const compact = variant === 'compact';
  const isNew = compact && now - topic.publishedAt < NEWS_NEW_MS;
  return (
    <li className={`topic topic-${variant}`} data-mark={markOf(topic)}>
      {!compact && <NewsThumb topic={topic} size="row" />}
      <div className="topic-body">
        <span className="topic-head">
          {isNew && <span className="topic-new" role="img" aria-label="nouveau" title="moins de 6 h" />}
          <TopicTitle topic={topic} className="topic-title" hint={compact} />
        </span>
        {variant === 'full' && topic.summary && <p className="topic-summary">{topic.summary}</p>}
        <span className="topic-foot">
          <TopicMeta topic={topic} now={now} />
          <NewsTags tags={topic.tags} max={compact ? 1 : undefined} />
        </span>
      </div>
    </li>
  );
}
