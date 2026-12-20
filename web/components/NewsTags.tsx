import type { NewsTag } from '../../shared/types';

/** The server's tags as small capsules, coloured by tone (red: alert, orange: threat, blue: release…). */
export function NewsTags({ tags, max }: { tags: NewsTag[]; max?: number }) {
  const shown = max === undefined ? tags : tags.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <span className="tags">
      {shown.map((t, i) => <span key={`${t.label}-${i}`} className={`tag tag-${t.tone}`}>{t.label}</span>)}
    </span>
  );
}
