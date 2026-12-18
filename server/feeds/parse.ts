import { createHash } from 'node:crypto';
import { decodeHTML } from 'entities';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { FeedItem, NewsCategory } from '../../shared/types.js';

const MAX_TITLE = 300;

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

/** Plain text only: tags removed first, then entities decoded; nothing here is ever rendered as HTML. */
export function cleanTitle(raw: string): string {
  // Decode once (escaped markup becomes real markup), strip it, decode again for double-encoded text.
  const text = decodeHTML(decodeHTML(raw).replace(/<[^>]*>/g, ' ')).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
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
    const itemSource = cleanTitle(text(it.source)) || source;
    items.push({
      id: createHash('sha1').update(link).digest('hex'),
      category,
      source: itemSource,
      title: stripSourceSuffix(title, itemSource),
      link,
      publishedAt: parseDate(it.pubDate, it.published, it.updated, it['dc:date']),
    });
  }
  return items;
}
