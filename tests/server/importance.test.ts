import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { NewsCategory, NewsTopic } from '../../shared/types.js';
import { buildTopics, outletKey, pickUne, sameStory, tagItem, type StoredItem } from '../../server/feeds/importance.js';
import { CERT_ALERTE_URL, CERT_AVIS_URL, NEGATIVES, POSITIVES, type TitleCase } from '../fixtures/titles.js';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 20, 12);

const FEEDS: Record<string, string> = {
  BleepingComputer: 'https://www.bleepingcomputer.com/feed/',
  'The Hacker News': 'https://feeds.feedburner.com/TheHackersNews',
  Zataz: 'https://www.zataz.com/feed/',
  'CERT-FR alertes': CERT_ALERTE_URL,
  'CERT-FR avis': CERT_AVIS_URL,
  'Hacker News': 'https://hnrss.org/frontpage?points=150',
  'Chrome for Developers': 'https://developer.chrome.com/static/blog/feed.xml',
  Korben: 'https://korben.info/feed',
};

let seq = 0;
function item(over: Partial<StoredItem> & { title: string }): StoredItem {
  seq += 1;
  const source = over.source ?? (over.category === 'devweb' ? 'Korben' : 'BleepingComputer');
  return {
    id: `item-${seq}`,
    feedUrl: FEEDS[source] ?? `https://example.com/${seq}/feed`,
    category: 'cyber',
    source,
    link: `https://example.com/article/${seq}`,
    summary: null,
    imageUrl: null,
    points: null,
    publishedAt: NOW - HOUR,
    fetchedAt: NOW,
    ...over,
  };
}

function fromCase(c: TitleCase): StoredItem {
  return item({ title: c.title, category: c.category, summary: c.summary ?? null, points: c.points ?? null,
    ...(c.feedUrl ? { feedUrl: c.feedUrl, source: c.feedUrl === CERT_ALERTE_URL ? 'CERT-FR alertes' : 'CERT-FR avis' } : {}) });
}

const labels = (i: StoredItem): string[] => tagItem(i).tags.map((t) => t.label);

describe('tagItem', () => {
  it.each(POSITIVES.map((c) => [c.title, c] as const))('tags « %s »', (_t, c) => {
    expect(labels(fromCase(c)).sort()).toEqual([...c.tags].sort());
  });

  it.each(NEGATIVES.map((c) => [`${c.category}: ${c.title}`, c] as const))('does not tag « %s »', (_t, c) => {
    expect(tagItem(fromCase(c))).toEqual({ tags: [], weight: 0 });
  });

  it('gives each tag its weight and tone', () => {
    const t = tagItem(item({ title: 'Ransomware gang leaks data after zero-day attack, CVE-2026-1111 critical', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes' }));
    expect(t.tags).toEqual([
      { label: 'Alerte CERT-FR', tone: 'red' },
      { label: 'Exploitée', tone: 'red' },
      { label: 'Critique', tone: 'red' },
      { label: 'Rançongiciel', tone: 'orange' },
      { label: 'Fuite de données', tone: 'orange' },
      { label: 'CVE-2026-1111', tone: 'orange' },
    ]);
    expect(t.weight).toBe(10 + 8 + 6 + 5 + 5 + 3);
    expect(tagItem(item({ title: 'Vulnérabilité dans Apache', feedUrl: CERT_AVIS_URL, source: 'CERT-FR avis' })))
      .toEqual({ tags: [{ label: 'Avis CERT-FR', tone: 'grey' }], weight: 2 });
    expect(tagItem(item({ category: 'devweb', title: 'Chrome 143 is now available' })))
      .toEqual({ tags: [{ label: 'Sortie', tone: 'blue' }], weight: 4 });
  });

  it('Sortie: release words count in the title only; tech + version in title or summary', () => {
    const tag = (over: Partial<StoredItem> & { title: string }) => tagItem(item({ category: 'devweb', ...over })).tags.map((t) => t.label);
    expect(tag({ title: 'Apple dévoile du neuf', summary: 'Apple lance un nouveau MacBook Air' })).toEqual([]);
    expect(tag({ title: 'Go 1.28 RC 1 is released' })).toEqual(['Sortie']);
    expect(tag({ title: 'Une nouveauté de plus', summary: 'La mise à jour apporte TypeScript 7.1 et ses nouveautés' })).toEqual(['Sortie']);
  });

  it('weights Populaire 4 from 300 points and 6 from 600', () => {
    const hn = (points: number) => tagItem(item({ category: 'devweb', source: 'Hacker News', title: 'Show HN: something', points }));
    expect(hn(299)).toEqual({ tags: [], weight: 0 });
    expect(hn(300)).toEqual({ tags: [{ label: 'Populaire', tone: 'green' }], weight: 4 });
    expect(hn(312).weight).toBe(4);
    expect(hn(599).weight).toBe(4);
    expect(hn(600).weight).toBe(6);
    expect(hn(650).weight).toBe(6);
  });

  it('labels the first CVE found, upper-cased', () => {
    expect(labels(item({ title: 'Fixes for cve-2026-5555 and CVE-2026-6666' }))).toEqual(['CVE-2026-5555']);
    expect(labels(item({ title: 'Patch released', summary: 'Tracked as CVE-2025-123456.' }))).toEqual(['CVE-2025-123456']);
  });

  it('does not count breach alone, only with a data word', () => {
    expect(labels(item({ title: 'Breach at a regional bank' }))).toEqual([]);
    expect(labels(item({ title: 'Breach at a regional bank', summary: 'Data of 40,000 users stolen.' }))).toEqual(['Fuite de données']);
  });
});

describe('outletKey', () => {
  it('counts both CERT-FR feeds as one outlet', () => {
    const a = item({ title: 'a', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes' });
    const b = item({ title: 'b', feedUrl: CERT_AVIS_URL, source: 'CERT-FR avis' });
    expect(outletKey(a)).toBe('cert-fr');
    expect(outletKey(b)).toBe('cert-fr');
  });

  it('normalizes other outlets by name', () => {
    expect(outletKey(item({ title: 'a', source: ' BleepingComputer ' }))).toBe(outletKey(item({ title: 'b', source: 'bleepingcomputer' })));
    expect(outletKey(item({ title: 'a', source: 'Zataz' }))).not.toBe(outletKey(item({ title: 'b', source: 'The Hacker News' })));
  });
});

describe('sameStory', () => {
  it('matches two items sharing a CVE', () => {
    expect(sameStory(
      item({ title: 'Fortinet warns of FortiOS flaw CVE-2026-24858', source: 'BleepingComputer' }),
      item({ title: 'Hackers target Fortinet devices (CVE-2026-24858)', source: 'The Hacker News' }),
    )).toBe(true);
  });

  it('matches similar headlines (Jaccard ≥ 0.5 on significant words, accents ignored)', () => {
    expect(sameStory(
      item({ title: "Free victime d'une fuite de données massive : 19 millions de clients", source: 'Zataz' }),
      item({ title: 'Fuite de donnees massive chez Free : 19 millions de clients touchés', source: 'BleepingComputer' }),
    )).toBe(true);
  });

  it('never matches two different CVEs, however similar the titles', () => {
    expect(sameStory(
      item({ title: 'Critical flaw in Ivanti EPMM (CVE-2026-1111)' }),
      item({ title: 'Critical flaw in Ivanti EPMM (CVE-2026-2222)', source: 'The Hacker News' }),
    )).toBe(false);
  });

  it('does not match unrelated stories that share a few words', () => {
    expect(sameStory(
      item({ title: 'Microsoft Teams outage hits users across Europe' }),
      item({ title: 'Microsoft Teams gets new meeting features', source: 'The Hacker News' }),
    )).toBe(false);
    expect(sameStory(
      item({ category: 'devweb', title: 'New in Chrome 142', source: 'Chrome for Developers' }),
      item({ category: 'devweb', title: 'New in Chrome 143', source: 'Chrome for Developers' }),
    )).toBe(false);
  });

  it('does not merge short titles that only share one or two words', () => {
    const pairs: Array<[string, string]> = [
      ['Release notes', 'Weekly release notes'],
      ['Weekly update', 'Weekly update: Chrome'],
      ['Release notes', 'Release notes'],
    ];
    for (const [a, b] of pairs) {
      expect(sameStory(item({ title: a }), item({ title: b, source: 'The Hacker News' }))).toBe(false);
    }
  });

  it('matches a real same story sharing at least 3 significant words', () => {
    expect(sameStory(
      item({ title: 'Microsoft patche une faille critique dans Exchange Server' }),
      item({ title: 'Faille critique dans Exchange Server : Microsoft publie un correctif', source: 'Zataz' }),
    )).toBe(true);
  });

  it('never matches across categories', () => {
    expect(sameStory(
      item({ category: 'cyber', title: 'Chrome 143 fixes CVE-2026-7777' }),
      item({ category: 'devweb', title: 'Chrome 143 fixes CVE-2026-7777' }),
    )).toBe(false);
  });
});

function only(topics: Record<NewsCategory, NewsTopic[]>, cat: NewsCategory): NewsTopic {
  expect(topics[cat]).toHaveLength(1);
  return topics[cat][0]!;
}

describe('buildTopics', () => {
  it('groups the same CVE from two outlets into one topic titled by the oldest item', () => {
    const bc = item({ title: 'Fortinet warns of critical FortiOS flaw CVE-2026-24858 exploited in attacks', source: 'BleepingComputer',
      publishedAt: NOW - 5 * HOUR });
    const thn = item({ title: 'Fortinet patches actively exploited FortiOS bug (CVE-2026-24858)', source: 'The Hacker News',
      publishedAt: NOW - 2 * HOUR });
    const t = only(buildTopics([thn, bc], NOW), 'cyber');
    expect(t).toMatchObject({ id: `cyber:${bc.id}`, title: bc.title, link: bc.link, source: 'BleepingComputer', otherSources: ['The Hacker News'],
      publishedAt: NOW - 2 * HOUR, category: 'cyber' });
    expect(t.tags.map((x) => x.label)).toEqual(['Exploitée', 'Critique', 'CVE-2026-24858', '2 sources']);
    expect(t.tags.at(-1)).toEqual({ label: '2 sources', tone: 'grey' });
    expect(t.score).toBe(8 + 6 + 3 + 3);
    expect(t.important).toBe(true);
  });

  it('counts CERT-FR alerte + avis on one CVE as a single outlet', () => {
    const alerte = item({ title: 'Vulnérabilité dans Ivanti EPMM (CVE-2026-1111)', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes',
      publishedAt: NOW - 3 * HOUR });
    const avis = item({ title: 'Multiples vulnérabilités dans Ivanti (CVE-2026-1111)', feedUrl: CERT_AVIS_URL, source: 'CERT-FR avis',
      publishedAt: NOW - HOUR });
    const t = only(buildTopics([alerte, avis], NOW), 'cyber');
    expect(t.otherSources).toEqual([]);
    expect(t.tags.map((x) => x.label)).toEqual(['Alerte CERT-FR', 'CVE-2026-1111', 'Avis CERT-FR']);
    expect(t.score).toBe(10 + 3 + 2);
  });

  it('lists three outlets as « 3 sources » weighted 6, CERT-FR once', () => {
    const items = [
      item({ title: 'Faille CVE-2026-3333 dans Exchange', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes', publishedAt: NOW - 4 * HOUR }),
      item({ title: 'Exchange : CVE-2026-3333', feedUrl: CERT_AVIS_URL, source: 'CERT-FR avis', publishedAt: NOW - 3 * HOUR }),
      item({ title: 'Microsoft Exchange CVE-2026-3333', source: 'BleepingComputer', publishedAt: NOW - 2 * HOUR }),
      item({ title: 'Exchange flaw CVE-2026-3333', source: 'Zataz', publishedAt: NOW - HOUR }),
    ];
    const t = only(buildTopics(items, NOW), 'cyber');
    expect(t.source).toBe('CERT-FR alertes');
    expect(t.otherSources).toEqual(['BleepingComputer', 'Zataz']);
    expect(t.tags.map((x) => x.label)).toContain('3 sources');
    expect(t.score).toBe(10 + 3 + 2 + 6);
  });

  it('merges repeats from the same outlet without a « N sources » tag', () => {
    const a = item({ title: 'LockBit ransomware hits French hospital network', publishedAt: NOW - 3 * HOUR });
    const b = item({ title: 'LockBit ransomware hits French hospital network (update)', publishedAt: NOW - HOUR });
    const t = only(buildTopics([a, b], NOW), 'cyber');
    expect(t.id).toBe(`cyber:${a.id}`);
    expect(t.otherSources).toEqual([]);
    expect(t.tags.map((x) => x.label)).toEqual(['Rançongiciel']);
  });

  it('never merges two different CVEs, even through a third item similar to both', () => {
    const a = item({ title: 'Critical Ivanti EPMM flaw under attack CVE-2026-1111', source: 'BleepingComputer', publishedAt: NOW - 3 * HOUR });
    const bridge = item({ title: 'Critical Ivanti EPMM flaw under attack', source: 'Zataz', publishedAt: NOW - 2 * HOUR });
    const c = item({ title: 'Critical Ivanti EPMM flaw under attack CVE-2026-2222', source: 'The Hacker News', publishedAt: NOW - HOUR });
    const topics = buildTopics([a, bridge, c], NOW).cyber;
    expect(topics.map((t) => t.id)).toEqual([`cyber:${c.id}`, `cyber:${a.id}`]);
    expect(topics[1]!.otherSources).toEqual(['Zataz']);
    expect(topics[0]!.otherSources).toEqual([]);
  });

  it('keeps categories apart', () => {
    const t = buildTopics([
      item({ category: 'cyber', title: 'Chrome 143 security fixes' }),
      item({ category: 'devweb', title: 'Chrome 143 security fixes' }),
    ], NOW);
    expect(t.cyber).toHaveLength(1);
    expect(t.devweb).toHaveLength(1);
  });

  it('gives one link listed in both columns two topics with two distinct ids; the image keeps the raw item id', () => {
    const shared = 'https://example.com/shared-article';
    const a = item({ title: 'Une faille dans Zorbo', category: 'cyber', link: shared, imageUrl: 'https://img.example/z.jpg' });
    const b = { ...item({ title: 'Une faille dans Zorbo', category: 'devweb', link: shared, imageUrl: 'https://img.example/z.jpg' }), id: a.id };
    const t = buildTopics([a, b], NOW);
    expect(t.cyber[0]!.id).toBe(`cyber:${a.id}`);
    expect(t.devweb[0]!.id).toBe(`devweb:${a.id}`);
    expect(t.cyber[0]!.image).toMatch(new RegExp(`^/api/media/${a.id}\\?v=[0-9a-f]{8}$`));
  });

  it('takes image and summary from the first member that has one, oldest first', () => {
    const a = item({ title: 'Fortinet FortiOS CVE-2026-24858', source: 'BleepingComputer', publishedAt: NOW - 5 * HOUR });
    const b = item({ title: 'FortiOS CVE-2026-24858 exploited', source: 'Zataz', publishedAt: NOW - 4 * HOUR, summary: 'Résumé B',
      imageUrl: 'https://img.example/b.jpg' });
    const c = item({ title: 'Fortinet CVE-2026-24858', source: 'The Hacker News', publishedAt: NOW - 3 * HOUR, summary: 'Résumé C',
      imageUrl: 'https://img.example/c.jpg' });
    const t = only(buildTopics([c, b, a], NOW), 'cyber');
    expect(t.image).toBe(`/api/media/${b.id}?v=${createHash('sha1').update('https://img.example/b.jpg').digest('hex').slice(0, 8)}`);
    expect(t.summary).toBe('Résumé B');
    expect(t.id).toBe(`cyber:${a.id}`);
    const lone = only(buildTopics([item({ title: 'Nothing here' })], NOW), 'cyber');
    expect(lone.image).toBeNull();
    expect(lone.summary).toBeNull();
  });

  it('sorts each category by publishedAt desc and always returns both categories', () => {
    const old = item({ title: 'Older story about routers', publishedAt: NOW - 10 * HOUR });
    const recent = item({ title: 'Recent story about printers', publishedAt: NOW - HOUR });
    const t = buildTopics([old, recent], NOW);
    expect(t.cyber.map((x) => x.id)).toEqual([`cyber:${recent.id}`, `cyber:${old.id}`]);
    expect(t.devweb).toEqual([]);
    expect(buildTopics([], NOW)).toEqual({ devweb: [], cyber: [] });
  });

  it.each([
    [23, 10, true],
    [47, 6, true],
    [71, 3, false],
    [73, 0, false],
  ])('applies freshness at %i h: Alerte CERT-FR scores %d', (hours, score, important) => {
    const t = only(buildTopics([item({ title: 'Vulnérabilité dans Apache', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes',
      publishedAt: NOW - hours * HOUR })], NOW), 'cyber');
    expect(t.score).toBe(score);
    expect(t.important).toBe(important);
    expect(t.tags.map((x) => x.label)).toEqual(['Alerte CERT-FR']);
  });

  it('scores 8 at 47 h as 4.8 (no float noise)', () => {
    const t = only(buildTopics([item({ title: 'Zero-day in Sophos firewall', publishedAt: NOW - 47 * HOUR })], NOW), 'cyber');
    expect(t.score).toBe(4.8);
  });

  it('uses fetchedAt for an undated item', () => {
    const t = only(buildTopics([item({ title: 'Vulnérabilité dans Apache', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes',
      publishedAt: null, fetchedAt: NOW - 30 * HOUR })], NOW), 'cyber');
    expect(t.publishedAt).toBe(NOW - 30 * HOUR);
    expect(t.score).toBe(6);
  });

  it('dates a group by its newest member and ages it from there', () => {
    const a = item({ title: 'Faille CVE-2026-4444 dans Exchange', feedUrl: CERT_ALERTE_URL, source: 'CERT-FR alertes', publishedAt: NOW - 80 * HOUR });
    const b = item({ title: 'Exchange CVE-2026-4444', source: 'Zataz', publishedAt: null, fetchedAt: NOW - 2 * HOUR });
    const t = only(buildTopics([a, b], NOW), 'cyber');
    expect(t.id).toBe(`cyber:${a.id}`);
    expect(t.publishedAt).toBe(NOW - 2 * HOUR);
    expect(t.score).toBe(10 + 3 + 3);
  });
});

function topic(id: string, category: NewsCategory, score: number, publishedAt = NOW - HOUR): NewsTopic {
  return { id, category, title: id, link: `https://example.com/${id}`, source: 's', otherSources: [], summary: null, image: null,
    publishedAt, tags: [], score, important: score >= 6 };
}

describe('pickUne', () => {
  it('keeps at most 5 candidates and includes the best of each category', () => {
    const cyber = [20, 18, 16, 14, 12, 10, 8].map((s, i) => topic(`c${i}`, 'cyber', s));
    const devweb = [topic('w0', 'devweb', 6), topic('w1', 'devweb', 4)];
    expect(pickUne({ cyber, devweb })).toEqual(['c0', 'c1', 'c2', 'c3', 'w0']);
  });

  it('does not force a category with no candidate', () => {
    const cyber = [20, 18, 16, 14, 12, 10].map((s, i) => topic(`c${i}`, 'cyber', s));
    expect(pickUne({ cyber, devweb: [topic('w0', 'devweb', 5.9)] })).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
  });

  it('orders by score then date', () => {
    const une = pickUne({
      cyber: [topic('old', 'cyber', 8, NOW - 5 * HOUR), topic('new', 'cyber', 8, NOW - HOUR), topic('top', 'cyber', 10, NOW - 9 * HOUR)],
      devweb: [topic('web', 'devweb', 9)],
    });
    expect(une).toEqual(['top', 'web', 'new', 'old']);
  });

  it('tops up to 3 with the best topics scoring ≥ 3', () => {
    const une = pickUne({
      cyber: [topic('c8', 'cyber', 8), topic('c2', 'cyber', 2.4)],
      devweb: [topic('w3', 'devweb', 3), topic('w4', 'devweb', 4), topic('w1', 'devweb', 1)],
    });
    expect(une).toEqual(['c8', 'w4', 'w3']);
    expect(pickUne({ cyber: [topic('c3', 'cyber', 3)], devweb: [] })).toEqual(['c3']);
  });

  it('returns nothing when no topic reaches 3', () => {
    expect(pickUne({ cyber: [topic('a', 'cyber', 2.9), topic('b', 'cyber', 0)], devweb: [topic('c', 'devweb', 1.2)] })).toEqual([]);
    expect(pickUne({ cyber: [], devweb: [] })).toEqual([]);
  });

  it('picks from real topics: the best cyber and the best web story make the une', () => {
    const items = [
      item({ title: 'Microsoft patche une faille zero-day activement exploitée (CVE-2026-21345)', publishedAt: NOW - 2 * HOUR }),
      item({ title: 'Critical RCE in FortiOS (CVSS 9.8)', source: 'The Hacker News', publishedAt: NOW - 3 * HOUR }),
      item({ category: 'devweb', source: 'Hacker News', title: 'Why we left the cloud', points: 650, publishedAt: NOW - HOUR }),
      item({ category: 'devweb', title: 'Critical CSS: how to inline above-the-fold styles', publishedAt: NOW - HOUR }),
    ];
    const topics = buildTopics(items, NOW);
    const byTitle = (t: string) => [...topics.cyber, ...topics.devweb].find((x) => x.title.startsWith(t))!.id;
    // 11, then the two 6s newest first; « Critical CSS » never tags in the web column.
    expect(pickUne(topics)).toEqual([byTitle('Microsoft'), byTitle('Why we left'), byTitle('Critical RCE')]);
  });
});

describe('fix round 1', () => {
  it('groups by title CVEs only: a roundup listing two CVEs never bridges two stories', () => {
    const a = item({ title: 'Ivanti EPMM flaw CVE-2026-1111 under attack', source: 'BleepingComputer', publishedAt: NOW - 5 * HOUR });
    // Same words as both stories, and both CVEs in its summary: the old code merged all three.
    const roundup = item({ title: 'Ivanti EPMM flaw under attack', feedUrl: CERT_AVIS_URL, source: 'CERT-FR avis',
      summary: 'Correctifs pour CVE-2026-1111 and CVE-2026-2222.', publishedAt: NOW - 4 * HOUR });
    const b = item({ title: 'Ivanti EPMM flaw CVE-2026-2222 under attack', source: 'The Hacker News', publishedAt: NOW - 3 * HOUR });
    const topics = buildTopics([a, roundup, b], NOW).cyber;
    // A and B each represent their own topic (the roundup joins the first one it matches).
    expect(topics.map((t) => t.id)).toEqual([`cyber:${b.id}`, `cyber:${a.id}`]);
    expect(topics[1]!.otherSources).toEqual(['CERT-FR']);
    // the summary CVE still tags the roundup
    expect(labels(roundup)).toEqual(['CVE-2026-1111', 'Avis CERT-FR']);
  });

  it('a title listing two CVEs joins a group on one of them, then a group on the other no longer fits', () => {
    const a = item({ title: 'Exchange CVE-2026-1111 patched', source: 'BleepingComputer', publishedAt: NOW - 5 * HOUR });
    const roundup = item({ title: 'Patch Tuesday: CVE-2026-1111 and CVE-2026-2222', source: 'Zataz', publishedAt: NOW - 4 * HOUR });
    const b = item({ title: 'SharePoint CVE-2026-2222 exploited', source: 'The Hacker News', publishedAt: NOW - 3 * HOUR });
    const topics = buildTopics([a, roundup, b], NOW).cyber;
    expect(topics.map((t) => t.id)).toEqual([`cyber:${b.id}`, `cyber:${a.id}`]);
    expect(topics[1]!.otherSources).toEqual(['Zataz']);
    expect(topics[0]!.otherSources).toEqual([]);
  });

  it('still groups a single-CVE story across two outlets', () => {
    const a = item({ title: 'Citrix NetScaler CVE-2026-5050 exploited', source: 'BleepingComputer', publishedAt: NOW - 3 * HOUR });
    const b = item({ title: 'NetScaler bug CVE‑2026‑5050 hit by attackers', source: 'Zataz', publishedAt: NOW - 2 * HOUR,
      summary: 'Voir aussi CVE-2026-9999.' });
    const t = only(buildTopics([a, b], NOW), 'cyber');
    expect(t.otherSources).toEqual(['Zataz']);
    expect(t.tags.map((x) => x.label)).toContain('2 sources');
  });

  it('does not take the Zero Day Initiative for a zero-day', () => {
    expect(labels(item({ title: 'Zero Day Initiative discloses bugs in Foxit' }))).toEqual([]);
    expect(labels(item({ title: 'Trend Micro Zero-Day Initiative report' }))).toEqual([]);
    expect(labels(item({ title: 'Two zero days patched in iOS' }))).toEqual(['Exploitée']);
    expect(labels(item({ title: 'Apple fixes zeroday in WebKit' }))).toEqual(['Exploitée']);
    expect(labels(item({ title: 'Google confirms 0days in Android' }))).toEqual(['Exploitée']);
  });

  it('tags active exploitation as Exploitée', () => {
    expect(labels(item({ title: 'CISA warns of active exploitation of Craft CMS bug' }))).toEqual(['Exploitée']);
    expect(labels(item({ title: 'Veeam flaw under actively exploitation' }))).toEqual(['Exploitée']);
    expect(labels(item({ title: 'Faille Cisco : exploitation active confirmée' }))).toEqual(['Exploitée']);
  });

  it('does not count a memory leak as a data leak', () => {
    expect(labels(item({ title: 'Memory leak in OpenSSL TLS handshake' }))).toEqual([]);
    expect(labels(item({ title: 'Fixing memory leaks in Node services' }))).toEqual([]);
    expect(labels(item({ title: 'Une fuite mémoire dans le noyau Linux' }))).toEqual([]);
    expect(labels(item({ title: 'Customer database leaked by insider' }))).toEqual(['Fuite de données']);
  });

  it.each([
    ['Apache flaw has CVSS 3.1 base score of 9.8', true],
    ['Apache flaw scores CVSS v3.1 9.8', true],
    ['Faille Apache, score CVSS de 9,8', true],
    ['CVSS 9.0 bug in Struts', true],
    ['Apache flaw has CVSS 3.1 base score of 8.8', false],
    ['CVSS v4 score 7.5 for a Jenkins bug', false],
  ])('CVSS: « %s » → Critique %s', (title, critical) => {
    expect(labels(item({ title }))).toEqual(critical ? ['Critique'] : []);
  });

  it('reads Unicode hyphens in CVE ids', () => {
    expect(labels(item({ title: 'Patch for CVE‑2026‑1234 is out' }))).toEqual(['CVE-2026-1234']);
    expect(labels(item({ title: 'Patch for CVE—2026—1234 is out' }))).toEqual(['CVE-2026-1234']);
    expect(labels(item({ title: 'Patch for CVE−2026−1234 is out' }))).toEqual(['CVE-2026-1234']);
  });

  it('orders the une by id when score and date are equal', () => {
    expect(pickUne({ cyber: [topic('c', 'cyber', 8), topic('b', 'cyber', 8)], devweb: [topic('a', 'devweb', 8)] }))
      .toEqual(['a', 'b', 'c']);
  });
});
