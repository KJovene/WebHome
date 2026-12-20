/**
 * Turns stored feed items into the veille's topics: tags, grouping of the same story across outlets,
 * score and the daily « À la une ». Pure and rule-based (spec 2026-12-20 §6 + §6.1); every word list,
 * weight and threshold is in rules.ts.
 */
import { createHash } from 'node:crypto';
import type { NewsCategory, NewsTag, NewsTopic } from '../../shared/types.js';
import {
  BREACH_CONTEXT_TERMS, BREACH_TERMS, CERT_FR, CRITICAL_TERMS, EXPLOITED_TERMS, FRESHNESS, IMPORTANT_SCORE, JACCARD_MIN, MIN_SHARED_WORDS,
  KNOWN_TECH, LEAK_TERMS, MIN_WORD_LENGTH, POPULAR_TIERS, RANSOMWARE_TERMS, RELEASE_TERMS, SOURCES_TAG, STOP_WORDS,
  TAGS, TAG_ORDER, UNE, VERSION_NUMBER, sourcesLabel, type TagKind,
} from './rules.js';

/** A `feed_items` row, camel-cased. */
export interface StoredItem {
  id: string; feedUrl: string; category: NewsCategory; source: string; title: string; link: string;
  summary: string | null; imageUrl: string | null; points: number | null; publishedAt: number | null; fetchedAt: number;
}

const CATEGORIES: NewsCategory[] = ['devweb', 'cyber'];

// Whole words on normalized text: no letter or digit right before or after (Unicode-aware, unlike \b).
const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
const wholeWords = (terms: string[]): RegExp => new RegExp(`${START}(?:${terms.join('|')})${END}`, 'u');

const EXPLOITED = wholeWords(EXPLOITED_TERMS);
const CRITICAL = wholeWords(CRITICAL_TERMS);
const RANSOMWARE = wholeWords(RANSOMWARE_TERMS);
const LEAK = wholeWords(LEAK_TERMS);
const BREACH = wholeWords(BREACH_TERMS);
const BREACH_CONTEXT = wholeWords(BREACH_CONTEXT_TERMS);
const RELEASE = wholeWords(RELEASE_TERMS);
const TECH_VERSION = wholeWords([`(?:${KNOWN_TECH.join('|')}) ${VERSION_NUMBER}`]);
const CVE_ID = new RegExp(`${START}cve-(\\d{4})-(\\d{4,})${END}`, 'gu');
const NUMBER = new RegExp(`${START}v?(\\d+(?:[.,]\\d+)*)${END}`, 'gu');
const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

// Unicode hyphens, dashes and minus signs (« CVE‑2026‑1234 » with U+2011) read as '-'.
const DASHES = /[\u2010-\u2015\u2212\ufe63\uff0d]/g;

/** Lowercase, accents stripped, dashes unified, whitespace collapsed: the form every rule is written for. */
function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').replace(DASHES, '-').toLowerCase().replace(/\s+/g, ' ').trim();
}

const itemText = (i: StoredItem): string => normalize(i.summary ? `${i.title} ${i.summary}` : i.title);

/** CVE ids in order of appearance, upper-cased. */
function cveIds(text: string): string[] {
  return [...text.matchAll(CVE_ID)].map((m) => `CVE-${m[1]}-${m[2]}`);
}

function certFrFeed(i: StoredItem): 'alerte' | 'avis' | null {
  const m = CERT_FR.feedUrl.exec(i.feedUrl);
  return m ? (m[1]!.toLowerCase() as 'alerte' | 'avis') : null;
}

interface TagEntry { kind: TagKind; label: string; tone: NewsTag['tone']; weight: number }

function entry(kind: Exclude<TagKind, 'sources'>, label = TAGS[kind].label, weight = TAGS[kind].weight): TagEntry {
  return { kind, label, tone: TAGS[kind].tone, weight };
}

function tagEntries(i: StoredItem, text: string, cves: string[], title: string): TagEntry[] {
  const out: TagEntry[] = [];
  if (i.category === 'cyber') {
    const cert = certFrFeed(i);
    if (cert === 'alerte') out.push(entry('alerte'));
    if (EXPLOITED.test(text)) out.push(entry('exploitee'));
    if (CRITICAL.test(text)) out.push(entry('critique'));
    if (RANSOMWARE.test(text)) out.push(entry('rancongiciel'));
    if (LEAK.test(text) || (BREACH.test(text) && BREACH_CONTEXT.test(text))) out.push(entry('fuite'));
    if (cves[0]) out.push(entry('cve', cves[0]));
    if (cert === 'avis') out.push(entry('avis'));
  } else {
    // Release words in the title only (a summary « lance un nouveau MacBook » is no release); tech + version in title or summary.
    if (RELEASE.test(title) || TECH_VERSION.test(text)) out.push(entry('sortie'));
    const tier = i.points === null ? undefined : POPULAR_TIERS.find((t) => i.points! >= t.minPoints);
    if (tier) out.push(entry('populaire', undefined, tier.weight));
  }
  return out;
}

const sumWeights = (entries: TagEntry[]): number => entries.reduce((s, e) => s + e.weight, 0);
const toTags = (entries: TagEntry[]): NewsTag[] => entries.map(({ label, tone }) => ({ label, tone }));

/** The tags of one item (category-scoped, whole words, case- and accent-insensitive) and their total weight. */
export function tagItem(item: StoredItem): { tags: NewsTag[]; weight: number } {
  const text = itemText(item);
  const entries = tagEntries(item, text, cveIds(text), normalize(item.title));
  return { tags: toTags(entries), weight: sumWeights(entries) };
}

/** The outlet an item comes from: its normalized source name; both CERT-FR feeds are `'cert-fr'`. */
export function outletKey(item: StoredItem): string {
  return certFrFeed(item) ? CERT_FR.outlet : normalize(item.source);
}

const outletName = (item: StoredItem): string => (certFrFeed(item) ? CERT_FR.name : item.source.trim());

/** What grouping and scoring need of an item, computed once. */
interface Features {
  item: StoredItem;
  time: number;            // publishedAt ?? fetchedAt
  outlet: string;
  cves: Set<string>;       // CVE ids of the title only (summary ones tag, never group)
  words: Set<string>;      // significant title words
  numbers: Set<string>;    // numbers in the title (CVE ids excepted)
  entries: TagEntry[];
}

function features(item: StoredItem): Features {
  const text = itemText(item);
  const cves = cveIds(text);
  const normTitle = normalize(item.title);
  const title = normTitle.replace(CVE_ID, ' ');
  const words = new Set(title.split(WORD_SPLIT).filter((w) => w.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(w)));
  const numbers = new Set([...title.matchAll(NUMBER)].map((m) => m[1]!.replace(',', '.')));
  return { item, time: item.publishedAt ?? item.fetchedAt, outlet: outletKey(item), cves: new Set(cveIds(normTitle)), words, numbers,
    entries: tagEntries(item, text, cves, normTitle) };
}

const intersects = (a: Set<string>, b: Set<string>): boolean => [...a].some((x) => b.has(x));

/** Jaccard ≥ JACCARD_MIN and at least MIN_SHARED_WORDS significant words in common (short titles never merge on it). */
function similarWords(a: Set<string>, b: Set<string>): boolean {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  const union = a.size + b.size - shared;
  return shared >= MIN_SHARED_WORDS && shared / union >= JACCARD_MIN;
}

function sameStoryF(a: Features, b: Features): boolean {
  if (a.item.category !== b.item.category) return false;
  if (a.cves.size > 0 && b.cves.size > 0) return intersects(a.cves, b.cves);
  // Like two different CVEs: titles that both carry numbers and share none (« Chrome 142 » / « Chrome 143 »)
  // are different stories, however close their words.
  if (a.numbers.size > 0 && b.numbers.size > 0 && !intersects(a.numbers, b.numbers)) return false;
  return similarWords(a.words, b.words);
}

/**
 * Same story: same category, and a shared title CVE id, or (without CVE ids on both) Jaccard ≥ 0.5 on
 * significant title words with at least 3 words in common — never when both titles carry CVE ids with none
 * in common, nor, likewise, numbers with none in common (« Chrome 142 » / « Chrome 143 »).
 */
export function sameStory(a: StoredItem, b: StoredItem): boolean {
  return sameStoryF(features(a), features(b));
}

function freshness(ageMs: number): number {
  return FRESHNESS.find((f) => ageMs < f.maxAgeMs)?.factor ?? 0;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

const byTimeThenId = (a: Features, b: Features): number => a.time - b.time || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0);

/**
 * Single-link clustering by sameStory, items oldest first. Constraint on the title CVEs: in a group,
 * the members whose title carries CVE ids must all share at least one. So a CVE-less item similar to
 * two CVE stories cannot chain them, and neither can a roundup whose title lists both CVEs: it may join
 * a group whose CVE it lists, but then a group on another CVE no longer fits.
 */
function cluster(feats: Features[]): Features[][] {
  const parent = feats.map((_, i) => i);
  // Per root: CVE ids common to every member with title CVEs; null while no member has any.
  const common: (Set<string> | null)[] = feats.map((f) => (f.cves.size > 0 ? new Set(f.cves) : null));
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < feats.length; i++) {
    for (let j = i + 1; j < feats.length; j++) {
      const ri = find(i);
      const rj = find(j);
      if (ri === rj || !sameStoryF(feats[i]!, feats[j]!)) continue;
      const ci = common[ri] ?? null;
      const cj = common[rj] ?? null;
      let merged = ci ?? cj;
      if (ci && cj) {
        merged = new Set([...ci].filter((c) => cj.has(c)));
        if (merged.size === 0) continue;
      }
      parent[rj] = ri;
      common[ri] = merged;
    }
  }
  // feats is sorted oldest first, so each group lists its members oldest first.
  const groups = new Map<number, Features[]>();
  feats.forEach((f, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(f);
    else groups.set(r, [f]);
  });
  return [...groups.values()];
}

function toTopic(members: Features[], now: number): NewsTopic {
  // members are oldest first
  const rep = members[0]!;
  const newest = Math.max(...members.map((m) => m.time));

  // Union of tags: one per kind, the heaviest (the oldest on ties), so two CVEs or two HN scores do not add up.
  const byKind = new Map<TagKind, TagEntry>();
  for (const m of members) {
    for (const e of m.entries) {
      const cur = byKind.get(e.kind);
      if (!cur || e.weight > cur.weight) byKind.set(e.kind, e);
    }
  }
  const outlets = new Map<string, string>();
  for (const m of members) if (!outlets.has(m.outlet)) outlets.set(m.outlet, outletName(m.item));
  if (outlets.size >= SOURCES_TAG.minOutlets) {
    byKind.set('sources', { kind: 'sources', label: sourcesLabel(outlets.size), tone: SOURCES_TAG.tone,
      weight: SOURCES_TAG.weightPerExtraOutlet * (outlets.size - 1) });
  }
  const entries = TAG_ORDER.flatMap((k) => byKind.get(k) ?? []);
  const score = round2(sumWeights(entries) * freshness(now - newest));
  const withImage = members.find((m) => m.item.imageUrl !== null);

  return {
    // Category-prefixed: a link listed in both columns is two topics, with two ids.
    id: `${rep.item.category}:${rep.item.id}`,
    category: rep.item.category,
    title: rep.item.title,
    link: rep.item.link,
    source: rep.item.source,
    otherSources: [...outlets].filter(([key]) => key !== rep.outlet).map(([, name]) => name),
    summary: members.find((m) => m.item.summary !== null)?.item.summary ?? null,
    // The media route takes the raw item id; ?v= (ignored by the relay) changes the URL when the image does, past the 7-day browser cache.
    image: withImage ? `/api/media/${withImage.item.id}?v=${createHash('sha1').update(withImage.item.imageUrl!).digest('hex').slice(0, 8)}` : null,
    publishedAt: newest,
    tags: toTags(entries),
    score,
    important: score >= IMPORTANT_SCORE,
  };
}

/** Stored items → topics per category (grouped, tagged, scored at `now`), each list newest first. */
export function buildTopics(items: StoredItem[], now: number): Record<NewsCategory, NewsTopic[]> {
  const out: Record<NewsCategory, NewsTopic[]> = { devweb: [], cyber: [] };
  for (const cat of CATEGORIES) {
    const feats = items.filter((i) => i.category === cat).map(features).sort(byTimeThenId);
    out[cat] = cluster(feats)
      .map((members) => toTopic(members, now))
      .sort((a, b) => b.publishedAt - a.publishedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return out;
}

const byScoreThenDate = (a: NewsTopic, b: NewsTopic): number =>
  b.score - a.score || b.publishedAt - a.publishedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * « À la une »: topics scoring ≥ 6, at most 5, at least one per category that has a candidate; fewer
 * than 3 → topped up with the best topics scoring ≥ 3; none → empty. Ids by score, then date.
 */
export function pickUne(topics: Record<NewsCategory, NewsTopic[]>): string[] {
  const ranked = CATEGORIES.flatMap((c) => topics[c]).sort(byScoreThenDate);
  const candidates = ranked.filter((t) => t.score >= UNE.minScore);
  const picked = candidates.slice(0, UNE.maxTopics);

  for (const cat of CATEGORIES) {
    if (picked.some((t) => t.category === cat)) continue;
    const best = candidates.find((t) => t.category === cat);
    if (!best) continue;
    // Drop the weakest pick whose category keeps another one.
    for (let k = picked.length - 1; k >= 0; k--) {
      const cat2 = picked[k]!.category;
      if (picked.filter((t) => t.category === cat2).length > 1) {
        picked.splice(k, 1, best);
        break;
      }
    }
  }

  if (picked.length < UNE.minTopics) {
    for (const t of ranked) {
      if (picked.length >= UNE.minTopics) break;
      if (t.score >= UNE.topUpMinScore && !picked.includes(t)) picked.push(t);
    }
  }
  return picked.sort(byScoreThenDate).map((t) => t.id);
}
