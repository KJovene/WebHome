import { useState } from 'react';
import type { NewsTopic } from '../../shared/types';

/** 'row': 72×54 (4:3) next to a column row · 'card': 16:9, as wide as its une card. */
export type ThumbSize = 'row' | 'card';

const IMG_SIZE: Record<ThumbSize, { width: number; height: number }> = {
  row: { width: 72, height: 54 },
  card: { width: 640, height: 360 },
};

/** "BleepingComputer" → "BC", "The Hacker News" → "TH", "web.dev" → "WD", "Korben" → "K". */
function initials(source: string): string {
  const words = source.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
}

/**
 * The topic's image (same-origin relay, CSP img-src 'self') in a box of fixed ratio, so nothing moves
 * when it arrives. Without an image, or when it fails, the source initials on the category colour.
 */
export function NewsThumb({ topic, size }: { topic: NewsTopic; size: ThumbSize }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = topic.image;
  if (!src || src === failedSrc) {
    return (
      <span className={`thumb thumb-${size} thumb-fallback`} data-category={topic.category} aria-hidden="true">
        {initials(topic.source)}
      </span>
    );
  }
  return (
    <span className={`thumb thumb-${size}`}>
      <img
        src={src}
        {...IMG_SIZE[size]}
        loading="lazy"
        decoding="async"
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}
