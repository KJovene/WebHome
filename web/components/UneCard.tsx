import type { NewsTopic } from '../../shared/types';
import { NewsTags } from './NewsTags';
import { NewsThumb } from './NewsThumb';
import { TopicMeta, TopicTitle, alsoLabel } from './TopicRow';

/** One story of « À la une »: image, tags, headline, summary, sources. The lead card is the widest. */
export function UneCard({ topic, now, lead }: { topic: NewsTopic; now: number; lead: boolean }) {
  return (
    <article className="une-card" data-category={topic.category} data-lead={lead || undefined}>
      <NewsThumb topic={topic} size="card" />
      <div className="une-body">
        <NewsTags tags={topic.tags} />
        <h3 className="une-title"><TopicTitle topic={topic} className="une-title-text" /></h3>
        {topic.summary && <p className="une-summary">{topic.summary}</p>}
        <TopicMeta topic={topic} now={now} others="line" />
        {topic.otherSources.length > 0 && <p className="topic-also">{alsoLabel(topic.otherSources)}</p>}
      </div>
    </article>
  );
}
