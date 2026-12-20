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

/** Only the same-origin relay is ever an image source (CSP img-src 'self'); anything else is the fallback. */
const RELAY_PREFIX = '/api/media/';

/**
 * A box of fixed ratio, so nothing moves when the image arrives. The source initials on the category
 * colour are always its background; the relayed image sits on top, transparent until it has loaded.
 * When the image fails (or there is none) only the initials remain.
 */
export function NewsThumb({ topic, size }: { topic: NewsTopic; size: ThumbSize }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const src = topic.image && topic.image.startsWith(RELAY_PREFIX) ? topic.image : null;
  const showImage = src !== null && src !== failedSrc;
  return (
    <span
      className={`thumb thumb-${size} thumb-fallback`}
      data-category={topic.category}
      data-loaded={showImage && src === loadedSrc ? '' : undefined}
      aria-hidden="true"
    >
      {initials(topic.source)}
      {showImage && (
        <img
          key={src}
          ref={(el) => { if (el?.complete && el.naturalWidth > 0) setLoadedSrc(src); }}
          src={src}
          {...IMG_SIZE[size]}
          loading="lazy"
          decoding="async"
          alt=""
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
        />
      )}
    </span>
  );
}
