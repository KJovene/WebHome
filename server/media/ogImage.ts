import { decodeHTML } from 'entities';

const SCAN_BYTES = 200_000;
const MAX_TAGS = 500;
const MAX_TAG_LENGTH = 4_000;
const MAX_URL_LENGTH = 2_000;
/** In order of preference. */
const KEYS = ['og:image', 'og:image:url', 'twitter:image'];
// Attribute names are short and must follow a space: every match attempt is bounded, so the scan
// of a tag stays linear in its length.
const ATTR = /\s([a-z:_-]{1,40})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

function resolve(raw: string, baseUrl: string): string | null {
  const s = decodeHTML(raw.trim());
  if (!s || s.length > MAX_URL_LENGTH) return null;
  try {
    const u = new URL(s, baseUrl);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * The article's preview image: `og:image`, then `og:image:url`, then `twitter:image` (as `property`
 * or `name`), resolved against `baseUrl`, http(s) only. Scans `<meta>` tags of the first 200 KB.
 */
export function extractOgImage(html: string, baseUrl: string): string | null {
  const head = html.slice(0, SCAN_BYTES);
  // ASCII-only lowercasing keeps every index valid in `head` (toLowerCase turns 'İ' into 2 code units).
  const lower = head.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const found = new Map<string, string[]>();
  for (let at = lower.indexOf('<meta', 0), tags = 0; at !== -1 && tags < MAX_TAGS; at = lower.indexOf('<meta', at + 5), tags++) {
    const end = lower.indexOf('>', at);
    const tag = head.slice(at + 5, end === -1 ? at + MAX_TAG_LENGTH : Math.min(end, at + MAX_TAG_LENGTH));
    let key: string | null = null;
    let content: string | null = null;
    for (const m of tag.matchAll(ATTR)) {
      const name = m[1]!.toLowerCase();
      const value = m[2] ?? m[3] ?? m[4] ?? '';
      if (name === 'property' || name === 'name') key ??= value.trim().toLowerCase();
      else if (name === 'content') content ??= value;
    }
    if (key && content !== null && KEYS.includes(key)) found.set(key, [...(found.get(key) ?? []), content]);
  }
  for (const key of KEYS) {
    for (const value of found.get(key) ?? []) {
      const url = resolve(value, baseUrl);
      if (url) return url;
    }
  }
  return null;
}
