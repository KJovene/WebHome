import { createHash } from 'node:crypto';
import { decodeHTML } from 'entities';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { FeedItem, NewsCategory } from '../../shared/types.js';

const MAX_TITLE = 300;
const MAX_SUMMARY = 280;
const MAX_COUNT = 100_000;
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif|avif)$/i;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Never expand entities in the parser (DOCTYPE-declared ones included); text is decoded by decodeHTML.
  processEntities: false,
  isArray: (name) => name === 'item' || name === 'entry' || name === 'link',
});

/** Linear tag removal: each `<` scans at most 2000 chars, so hostile input of bare `<` cannot go quadratic. Callers pre-slice. */
function stripTags(s: string): string {
  return s.replace(/<[^<>]{0,2000}>/g, ' ');
}

/** Plain text only: tags removed first, then entities decoded; nothing here is ever rendered as HTML. */
export function cleanTitle(raw: string): string {
  // Decode once (escaped markup becomes real markup), strip it, decode again for double-encoded text.
  const text = decodeHTML(stripTags(decodeHTML(raw.slice(0, 2_000)))).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text;
}

/**
 * Google News appends " - Publisher" to every title while the publisher is already shown as the
 * source: drops a trailing " - X" or " | X" when X is the item's source. Other titles are untouched.
 */
export function stripSourceSuffix(title: string, source: string): string {
  const name = source.trim().toLowerCase();
  if (!name) return title;
  for (const sep of [' - ', ' | ']) {
    const at = title.lastIndexOf(sep);
    if (at <= 0) continue;
    if (title.slice(at + sep.length).trim().toLowerCase() === name) return title.slice(0, at).trim() || title;
  }
  return title;
}

/** Plain text only, never HTML: tags stripped, entities decoded, whitespace collapsed, ≤ 280 chars cut at a word. */
export function toSummary(htmlOrText: string): string | null {
  // Same order as cleanTitle: escaped markup (&lt;p&gt;) becomes real markup, is stripped, then double-encoded text is decoded.
  // The 8 000-char cut can leave a tag half open (« <a href="… »): dropped with whatever follows it.
  const t = decodeHTML(stripTags(decodeHTML(htmlOrText.slice(0, 8_000)))).replace(/<[^<>]*$/, '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (!t) return null;
  if (t.length <= MAX_SUMMARY) return t;
  let head = t.slice(0, MAX_SUMMARY - 1);
  if (/[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1); // never split a surrogate pair
  const at = head.lastIndexOf(' ');
  return `${(at > 0 ? head.slice(0, at) : head).replace(/[\s,;:.\-–—]+$/, '')}…`;
}

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return text(v[0]);
  if (v && typeof v === 'object') return text((v as Record<string, unknown>)['#text']);
  return '';
}

function safeLink(raw: string): string | null {
  const s = decodeHTML(raw.trim());
  if (!s) return null;
  try {
    const { protocol } = new URL(s);
    return protocol === 'http:' || protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}

/** Absolute http(s) URL (relative ones resolved against the item link), else null. */
function safeImageUrl(raw: string, base: string): string | null {
  const s = decodeHTML(raw.trim());
  if (!s || s.length > 2000) return null;
  try {
    const u = new URL(s, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function isImageRef(url: string, type: string, medium: string): boolean {
  if (type) return /^image\//i.test(type);
  if (medium) return medium.toLowerCase() === 'image';
  try {
    return IMAGE_EXT.test(new URL(url, 'http://x.invalid').pathname);
  } catch {
    return false;
  }
}

function asList(v: unknown): Record<string, unknown>[] {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  return list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
}

function findImage(it: Record<string, any>, link: string): string | null {
  for (const key of ['media:content', 'media:thumbnail', 'enclosure']) {
    for (const el of asList(it[key])) {
      const url = text(el['@_url']);
      if (!url || !isImageRef(url, text(el['@_type']), text(el['@_medium']))) continue;
      const ok = safeImageUrl(url, link);
      if (ok) return ok;
    }
  }
  // Last resort: first <img src> of the HTML body (bounded scan; escaped markup is decoded first).
  for (const html of [it['content:encoded'], it.content, it.description, it.summary]) {
    const body = decodeHTML(text(html).slice(0, 50_000));
    const lower = body.toLowerCase();
    // Bounded: at most 20 `<img` tags tried, each matched against a short slice.
    for (let at = lower.indexOf('<img'), tries = 0; at !== -1 && tries < 20; at = lower.indexOf('<img', at + 4), tries++) {
      const m = /^<img\b[^>]{0,2000}?\bsrc\s*=\s*(?:"([^"]{1,2000})"|'([^']{1,2000})')/i.exec(body.slice(at, at + 4_100));
      const ok = m ? safeImageUrl(m[1] ?? m[2] ?? '', link) : null;
      if (ok) return ok;
    }
  }
  return null;
}

function isHnHost(url: string): boolean {
  try {
    return new URL(url.trim()).hostname === 'news.ycombinator.com';
  } catch {
    return false;
  }
}

function countAfter(label: RegExp, body: string): number | null {
  const m = label.exec(body);
  return m ? Number(m[1]) : null;
}

function pickLink(links: unknown, guid: unknown): string | null {
  const list = Array.isArray(links) ? links : links === undefined ? [] : [links];
  const objs = list.filter((l): l is Record<string, unknown> => !!l && typeof l === 'object');
  const alt = objs.find((l) => l['@_rel'] === 'alternate' && l['@_href']) ?? objs.find((l) => l['@_href'] && !l['@_rel']);
  const href = alt ?? objs.find((l) => l['@_href']);
  const candidates = [
    ...(href ? [text(href['@_href'])] : []),
    ...list.filter((l) => typeof l === 'string').map(String),
    ...(href ? [] : [text(objs[0])]),
    text(guid),
  ];
  for (const c of candidates) {
    const ok = safeLink(c);
    if (ok) return ok;
  }
  return null;
}

function parseDate(...values: unknown[]): number | null {
  for (const v of values) {
    const s = text(v);
    if (!s) continue;
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

/** Throws on malformed XML or when the document is neither RSS nor Atom. */
export function parseFeed(xml: string, category: NewsCategory, source: string): FeedItem[] {
  // Second layer behind processEntities:false. Comments, PIs and CDATA removed first so they can neither hide nor fake a DOCTYPE.
  const skeleton = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, '');
  if (/<!ENTITY/i.test(skeleton) || /<!DOCTYPE[^>]*\[/i.test(skeleton)) throw new Error('XML entity declarations are not allowed');
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error(`Invalid XML: ${valid.err.msg}`);
  const doc = parser.parse(xml) as Record<string, any>;

  let rawItems: any[];
  if (doc.rss) rawItems = doc.rss.channel?.[0]?.item ?? doc.rss.channel?.item ?? [];
  else if (doc.feed) rawItems = doc.feed.entry ?? [];
  else if (doc['rdf:RDF']) rawItems = doc['rdf:RDF'].item ?? [];
  else throw new Error('Not an RSS or Atom feed');
  if (!Array.isArray(rawItems)) rawItems = [rawItems];

  const items: FeedItem[] = [];
  for (const it of rawItems) {
    if (!it || typeof it !== 'object') continue;
    const title = cleanTitle(text(it.title));
    const link = pickLink(it.link, it.guid);
    if (!title || !link) continue;
    // hnrss: the description is only links plus « Points: N » and « # Comments: N ».
    // Only trusted as HN when both labels are present and the item points at news.ycombinator.com.
    const descRaw = decodeHTML(text(it.description).slice(0, 20_000));
    const rawPoints = countAfter(/<p>\s*Points:\s*(\d{1,9})\s*<\/p>/i, descRaw);
    const rawComments = countAfter(/<p>\s*#\s*Comments:\s*(\d{1,9})\s*<\/p>/i, descRaw);
    const isHn = rawPoints !== null && rawComments !== null && [it.comments, it.guid, link].some((u) => isHnHost(text(u)));
    const points = isHn ? Math.min(rawPoints, MAX_COUNT) : null;
    const comments = isHn ? Math.min(rawComments, MAX_COUNT) : null;
    const summary = isHn ? null : toSummary(text(it.description) || text(it.summary) || text(it.content) || text(it['content:encoded']));
    const itemSource = cleanTitle(text(it.source)) || source;
    items.push({
      id: createHash('sha1').update(link).digest('hex'),
      category,
      source: itemSource,
      title: stripSourceSuffix(title, itemSource),
      link,
      publishedAt: parseDate(it.pubDate, it.published, it.updated, it['dc:date']),
      summary,
      imageUrl: findImage(it, link),
      points,
      comments,
    });
  }
  return items;
}
