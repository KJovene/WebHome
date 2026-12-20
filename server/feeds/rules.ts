/**
 * Every rule constant of the veille's importance engine (spec 2026-12-20 §6 + §6.1): tags, words,
 * weights, thresholds, stop words. The logic lives in importance.ts. No AI, only these fixed rules.
 *
 * Word lists are regex fragments matched as whole words against normalized text: lowercase, accents
 * stripped (NFD), whitespace collapsed — so write them without accents, in lowercase. Keep them
 * linear: plain alternatives and bounded optional parts, no nested quantifiers.
 */
import type { NewsCategory, NewsTagTone } from '../../shared/types.js';

const HOUR = 3_600_000;

export type TagKind = 'alerte' | 'exploitee' | 'critique' | 'rancongiciel' | 'fuite' | 'cve' | 'avis' | 'sortie' | 'populaire' | 'sources';

export interface TagRule { label: string; tone: NewsTagTone; weight: number; category: NewsCategory }

/** In display order. `cve` takes the CVE id as label; `populaire` and `sources` have their own weights below. */
export const TAGS: Record<Exclude<TagKind, 'sources'>, TagRule> = {
  alerte: { label: 'Alerte CERT-FR', tone: 'red', weight: 10, category: 'cyber' },
  exploitee: { label: 'Exploitée', tone: 'red', weight: 8, category: 'cyber' },
  critique: { label: 'Critique', tone: 'red', weight: 6, category: 'cyber' },
  rancongiciel: { label: 'Rançongiciel', tone: 'orange', weight: 5, category: 'cyber' },
  fuite: { label: 'Fuite de données', tone: 'orange', weight: 5, category: 'cyber' },
  cve: { label: 'CVE', tone: 'orange', weight: 3, category: 'cyber' },
  avis: { label: 'Avis CERT-FR', tone: 'grey', weight: 2, category: 'cyber' },
  sortie: { label: 'Sortie', tone: 'blue', weight: 4, category: 'devweb' },
  populaire: { label: 'Populaire', tone: 'green', weight: 4, category: 'devweb' },
};
export const TAG_ORDER: TagKind[] = ['alerte', 'exploitee', 'critique', 'rancongiciel', 'fuite', 'cve', 'avis', 'sortie', 'populaire', 'sources'];

/** Hacker News points: the first threshold reached gives the weight. */
export const POPULAR_TIERS: ReadonlyArray<{ minPoints: number; weight: number }> = [
  { minPoints: 600, weight: 6 },
  { minPoints: 300, weight: 4 },
];

/** « N sources »: grey, weight 3 × (N − 1), from 2 distinct outlets. */
export const SOURCES_TAG = { tone: 'grey' as NewsTagTone, weightPerExtraOutlet: 3, minOutlets: 2 };
export const sourcesLabel = (n: number): string => `${n} sources`;

/** Both CERT-FR feeds (alertes, avis) are one outlet; the feed URL path tells them apart. */
export const CERT_FR = {
  outlet: 'cert-fr',
  name: 'CERT-FR',
  feedUrl: /^https?:\/\/(?:www\.)?cert\.ssi\.gouv\.fr\/(alerte|avis)\//i,
};

export const EXPLOITED_TERMS = [
  // not the « Zero Day Initiative » (a bug bounty programme)
  'zero[- ]?days?(?! initiative)', '0-?days?',
  'activement exploitees?', 'actively exploited', 'exploited in the wild', 'exploitees?',
  'active(?:ly)? exploitation', 'exploitation active',
];

export const CRITICAL_TERMS = [
  'critical', 'critiques?', 'rce', 'remote code execution', 'execution de code a distance',
  // CVSS 9 / 9.8 / 10 / 10.0 (≥ 9.0), « CVSS: 9.8 », « CVSS v3.1 9.8 », « CVSS 3.1 base score of 9.8 », « score CVSS de 9,8 »
  'cvss(?: ?v?[234](?:\\.\\d)?)?(?: (?:base )?score)?(?: of| de)?:? ?(?:9(?:[.,]\\d)?|10(?:[.,]0)?)',
];

export const RANSOMWARE_TERMS = ['ransomwares?', 'rancongiciels?'];

/** Each one alone gives « Fuite de données ». */
// A « memory leak » / « fuite mémoire » is a bug, not a data leak.
export const LEAK_TERMS = ['data breach(?:es)?', 'fuites? de donnees', '(?<!memory )leak(?:s|ed)?', 'fuites?(?! (?:de )?memoire)'];
/** `breach` counts only with one of the context words somewhere in title + summary. */
export const BREACH_TERMS = ['breach(?:es)?'];
export const BREACH_CONTEXT_TERMS = ['data', 'donnees', 'records?', 'customers?', 'clients?', 'users?'];

/**
 * « Sortie »: a release word in the TITLE only, or a known tech followed by a version number in title or
 * summary. `stable`/`disponible` alone do not count.
 */
export const RELEASE_TERMS = [
  'released?', 'sortie', 'launch(?:es|ed)?', 'lance', 'now stable', 'version stable',
  'est (?:desormais |maintenant )?disponible', 'is (?:now )?available',
];
export const KNOWN_TECH = [
  'chrome', 'firefox', 'safari', 'node(?:\\.?js)?', 'deno', 'bun', 'react', 'vue(?:\\.?js)?', 'svelte', 'angular',
  'typescript', 'vite', 'next\\.?js', 'astro', 'tailwind(?: ?css)?',
];
export const VERSION_NUMBER = 'v?\\d+(?:\\.\\d+){0,3}';

/** Grouping: Jaccard on significant title words (≥ MIN_WORD_LENGTH chars, not a stop word, CVE ids removed). */
export const JACCARD_MIN = 0.5;
/** Significant title words two titles must share, besides JACCARD_MIN, to be grouped without a common CVE. */
export const MIN_SHARED_WORDS = 3;
export const MIN_WORD_LENGTH = 4;
/** Only words of ≥ 4 chars matter, so shorter stop words are not listed. */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  // English
  'about', 'above', 'after', 'again', 'against', 'also', 'among', 'been', 'before', 'being', 'below', 'between', 'both',
  'could', 'does', 'doing', 'down', 'during', 'each', 'even', 'every', 'from', 'further', 'have', 'having', 'here', 'into',
  'just', 'like', 'many', 'more', 'most', 'much', 'must', 'only', 'other', 'over', 'same', 'should', 'some', 'such',
  'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'under', 'until',
  'upon', 'very', 'were', 'what', 'when', 'where', 'which', 'while', 'will', 'with', 'within', 'without', 'would',
  'your', 'yours',
  // Français (sans accents)
  'ainsi', 'alors', 'apres', 'aussi', 'autre', 'autres', 'avant', 'avec', 'avoir', 'cela', 'celle', 'celui', 'cette',
  'ceux', 'chez', 'comme', 'contre', 'dans', 'deja', 'depuis', 'donc', 'elle', 'elles', 'encore', 'entre', 'etre',
  'leur', 'leurs', 'mais', 'meme', 'moins', 'notre', 'nous', 'peut', 'plus', 'pour', 'quand', 'quel', 'quelle',
  'quels', 'quelles', 'sans', 'selon', 'sera', 'sont', 'sous', 'tous', 'tout', 'toute', 'toutes', 'tres', 'vers',
  'votre', 'vous',
]);

/** Score = sum of weights × freshness of the topic's newest member; 0 at or beyond the window. */
export const FRESHNESS: ReadonlyArray<{ maxAgeMs: number; factor: number }> = [
  { maxAgeMs: 24 * HOUR, factor: 1 },
  { maxAgeMs: 48 * HOUR, factor: 0.6 },
  { maxAgeMs: 72 * HOUR, factor: 0.3 },
];

export const IMPORTANT_SCORE = 6;
export const UNE = { minScore: 6, maxTopics: 5, minTopics: 3, topUpMinScore: 3 };
