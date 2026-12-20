# Veille « journal de bord » Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove badminton and turn the Web/Cyber veille into a daily logbook: a rule-scored « À la une », thumbnails and summaries, tags, grouped stories, day separators — images served through a safe same-origin relay.

**Architecture:** The poller stores richer items (summary, image URL, HN points). A pure importance module turns stored items into grouped, tagged, scored `NewsTopic`s and picks the une; the server sends topics + une ids, the client only renders. Images found in feeds or via the article's `og:image` are fetched by an SSRF-safe fetcher and served from `/api/media/:id` with a disk cache.

**Tech Stack:** existing — Hono, better-sqlite3, fast-xml-parser, `entities`, React 19 + Vite, Vitest. No new runtime dependency unless noted (node:http/https/dns for the safe fetcher).

**Spec:** `docs/superpowers/specs/2026-12-20-veille-journal-design.md` (binding, incl. §6.1 precisions), on top of `docs/superpowers/specs/2026-12-17-webhome-design.md`.

## Global Constraints

- No AI/LLM call anywhere in the veille pipeline.
- CSP unchanged: `img-src 'self' data:` — every image is `/api/media/<itemId>` or a CSS fallback.
- Untrusted feed/article text rendered as React text only; links http(s) only; summaries plain text, ≤ 280 chars cut at a word.
- Categories are exactly `'devweb' | 'cyber'`; badminton removed everywhere (types, config, UI, tests, CSS).
- Tags, weights, thresholds exactly as spec §6 + §6.1; all rule constants in one file (`server/feeds/rules.ts`).
- Une: score ≥ 6, ≤ 5 topics, ≥ 1 per category when a candidate exists, top up to 3 with score ≥ 3, empty when none. Important = score ≥ 6. Scoring window 72 h; freshness 1 / 0.6 / 0.3 (< 24 h / < 48 h / < 72 h).
- Media: only image/jpeg|png|webp|gif|avif, checked by header AND magic bytes; SVG refused; ≤ 3 MB; 8 s; disk cache `DATA_DIR/media`, 7 days; `/api/media/:id` requires a session and answers `Cache-Control: private, max-age=604800`.
- Outbound fetches for article pages and images: http/https, ports 80/443 only, DNS resolved by the server, every non-public address refused (incl. IPv4-mapped IPv6 and numeric/decimal hosts), connect to the vetted address, ≤ 3 redirects each re-vetted. Article page: ≤ 1 MB, 5 s, ≤ 15 per refresh cycle, each item checked once.
- Overview: two columns, first row featured (counts as 2 slots → 7 topics with agents, 13 without), no page scroll at 1440×900 and 1920×1080.
- French UI; palette and animation rules unchanged.

## Review Focus

1. **SSRF through feed-supplied URLs** (image or article link pointing to `127.0.0.1`, `10.x`, `169.254.169.254`, `[::ffff:127.0.0.1]`, `http://2130706433/`, a public host redirecting to a private one, a hostname resolving to a private IP): every one refused before any connection. → Task 4 tests.
2. **Hostile "images"** (SVG, HTML served as `image/jpeg`, 50 MB body, slow drip): refused, nothing cached, no crash. → Task 4 tests.
3. **Tag false positives** on real titles: « critical CSS », « critical rendering path », « resources », « open source », « stable diffusion » must not tag; real cyber titles must. → Task 3 tests.
4. **Over-merging**: two different CVEs or two unrelated stories with similar words must not group; the same CVE from two outlets must; CERT-FR alertes + avis count as one source. → Task 3 tests.
5. **Layout stability**: thumbnails reserve their box (no shift), missing images show the CSS fallback, overview keeps no page scroll with the featured row. → Tasks 5–6 tests + visual check.

---

## Shared types (`shared/types.ts`) — names every task uses

```ts
export type NewsCategory = 'devweb' | 'cyber';
export interface FeedItem {            // parser output
  id: string; category: NewsCategory; source: string; title: string; link: string;
  publishedAt: number | null;
  summary: string | null; imageUrl: string | null; points: number | null; comments: number | null;
}
export type NewsTagTone = 'red' | 'orange' | 'blue' | 'green' | 'grey';
export interface NewsTag { label: string; tone: NewsTagTone }
export interface NewsTopic {
  id: string;                 // representative (oldest) item id
  category: NewsCategory;
  title: string; link: string; source: string;
  otherSources: string[];     // distinct outlets besides `source`, display names
  summary: string | null;
  image: string | null;       // '/api/media/<itemId>' or null
  publishedAt: number;        // newest member time (published_at ?? fetched_at)
  tags: NewsTag[]; score: number; important: boolean;
}
export interface FeedError { source: string; category: NewsCategory }
// DashboardState: news: Record<NewsCategory, NewsTopic[]>; une: string[] (topic ids, ordered); feedErrors
// StreamMessage:  { type: 'news'; news; une; feedErrors }
```

---

### Task 1: Remove badminton

**Files:** Modify `shared/types.ts` (category union only), `config/feeds.json`, `server/siteConfig.ts` (zod enum), `server/feeds/poller.ts` (`CATEGORIES`, empty news object), `server/stream.ts` (default providers), `web/components/NewsColumn.tsx` (`NEWS_COLUMNS`, labels), `web/pages/Overview.tsx`, `web/pages/VeillePage.tsx`, `web/theme.css`, `web/testing/state.ts`, and every test/fixture referencing badminton (`rg -l badminton`).

**Interfaces:** Produces `NewsCategory = 'devweb' | 'cyber'`; `CATEGORIES = ['devweb', 'cyber']`. The boot `reconcile()` already deletes rows of unconfigured feeds — add a test that badminton rows from an old DB disappear at boot.

- [ ] Step 1: failing tests — feeds config has no badminton entry and zod rejects `category: 'badminton'`; snapshot/news has exactly the keys `devweb`, `cyber`; old badminton rows removed at boot; Overview and Veille render exactly two columns « Dev web » and « Cyber ».
- [ ] Step 2–4: run → FAIL; implement; `npx vitest run && npm run typecheck` → PASS; `rg -n badminton --glob '!docs/**' --glob '!node_modules/**'` → nothing.
- [ ] Step 5: commit `feat: remove badminton from the veille`.

### Task 2: Richer items — summary, image URL, HN points

**Files:** Modify `server/feeds/parse.ts`, `server/feeds/poller.ts` (upsert + row type), `server/db.ts` (migration), `shared/types.ts` (`FeedItem` fields); fixtures `tests/fixtures/feeds/*.xml`; Test `tests/server/feeds.test.ts`, `tests/server/db.test.ts`.

**Interfaces:**
- `parseFeed(xml, category, source): FeedItem[]` now fills `summary`, `imageUrl`, `points`, `comments`.
- `toSummary(htmlOrText: string): string | null` (exported): strip tags, decode entities (`decodeHTML`), collapse whitespace, cut ≤ 280 at a word boundary with `…`, empty → null.
- Image order: `media:content`/`media:thumbnail` (image type or image extension) → `enclosure` with `type="image/*"` → first `<img src>` in `content:encoded`/`description`/Atom `content`; resolved against the item link; http(s) only; else null.
- Hacker News (hnrss): `points` / `comments` from « Points: N » / « # Comments: N » in the description; HN `summary` = null (its description is only links).
- DB: `feed_items` gains `summary TEXT`, `image_url TEXT`, `points INTEGER`, `comments INTEGER`, `image_checked INTEGER NOT NULL DEFAULT 0` — added with `ALTER TABLE … ADD COLUMN` when missing (no data loss). The refresh upsert writes them (existing rows get filled on the next refresh; `image_url` from the feed never overwritten by NULL once set by Task 4's discovery — use `COALESCE(excluded.image_url, feed_items.image_url)`).

- [ ] Step 1: failing tests with hand-written fixtures mirroring real markup: Smashing (`media:content` + `enclosure`), Korben (`enclosure` + `<img>` in `content:encoded`), The Hacker News / Zataz (`media:content url=…`), hnrss item (Points 312, Comments 107, summary null), CERT-FR item (summary from description); `toSummary` cuts at a word and decodes `&eacute;`; a `javascript:` image URL → null; migration adds the 5 columns to an old table without losing rows.
- [ ] Step 2–4: run → FAIL; implement; run → PASS.
- [ ] Step 5: commit `feat: store summaries, images and Hacker News points`.

### Task 3: Importance engine (pure)

**Files:** Create `server/feeds/rules.ts` (all word lists, weights, thresholds), `server/feeds/importance.ts`; Test `tests/server/importance.test.ts` (+ `tests/fixtures/titles.ts` with real-looking titles).

**Interfaces:**
- `interface StoredItem { id; feedUrl; category: NewsCategory; source: string; title; link; summary: string | null; imageUrl: string | null; points: number | null; publishedAt: number | null; fetchedAt: number }`
- `tagItem(item: StoredItem): { tags: NewsTag[]; weight: number }` — rules of spec §6/§6.1, category-scoped, whole words, accent/case-insensitive. CERT-FR detection by feed URL (`/alerte/` → « Alerte CERT-FR », `/avis/` → « Avis CERT-FR »). CVE label = first `CVE-\d{4}-\d{4,}` found (orange). Tones: red = Alerte CERT-FR, Exploitée, Critique; orange = Rançongiciel, Fuite de données, CVE; blue = Sortie; green = Populaire; grey = N sources, Avis CERT-FR.
- `outletKey(item): string` — normalized outlet; both CERT-FR feeds → `'cert-fr'`.
- `sameStory(a, b): boolean` — same category AND (share a CVE id OR Jaccard ≥ 0.5 on significant title words: lowercase, accents stripped, FR/EN stop words removed, length ≥ 4) AND NOT (both carry CVE ids with no id in common).
- `buildTopics(items: StoredItem[], now: number): Record<NewsCategory, NewsTopic[]>` — groups (single-link clustering by `sameStory`, same-outlet repeats included), representative = oldest member (title, link, source), `publishedAt` = newest member time (`publishedAt ?? fetchedAt`), image/summary = first member oldest→newest that has one (`image` = `/api/media/<memberId>`), `otherSources` = distinct other outlets' display names, tags = union (+ « N sources » grey when ≥ 2 distinct outlets, weight 3 × (N − 1)), `score` = weight sum × freshness (0 beyond 72 h), `important` = score ≥ 6; each category sorted by `publishedAt` desc.
- `pickUne(topics: Record<NewsCategory, NewsTopic[]>): string[]` — spec rule (≥ 6, ≤ 5, ≥ 1 per category if any candidate, top up to 3 with ≥ 3, else empty), ordered by score then date.

- [ ] Step 1: failing tests: each tag fires on a real positive title and stays silent on the negatives listed in Review Focus 3 (and « Web Vitals critical metrics » in devweb, « RCE » inside « resources »); « Sortie » for « Chrome 143 », « TypeScript 7.1 is now available », not for « stable diffusion »; Populaire at 300 (weight 4) and 600 (6); grouping: same CVE in BleepingComputer + The Hacker News → one topic « 2 sources » with oldest title; CERT-FR alerte + avis on one CVE → 1 outlet (no « 2 sources »); two different CVEs never merge; freshness multipliers at 23 h / 47 h / 71 h / 73 h; une picks ≤ 5, includes the best cyber and best web candidate, tops up to 3 with ≥ 3, returns [] when nothing ≥ 3; undated item uses fetchedAt.
- [ ] Step 2–4: run → FAIL; implement; run → PASS.
- [ ] Step 5: commit `feat: rule-based importance, grouping and une`.

### Task 4: Safe fetcher, image discovery and media relay

**Files:** Create `server/media/safeFetch.ts`, `server/media/ogImage.ts`, `server/media/store.ts`, `server/media/routes.ts`; Modify `server/feeds/poller.ts` (discovery after refresh), `server/app.ts` (mount route + Cache-Control exception), `server/index.ts` (daily media purge job); Test `tests/server/media.test.ts`, `tests/server/safeFetch.test.ts`.

**Interfaces:**
- `isPublicAddress(ip: string): boolean` — false for 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 224/4, 240/4, 255.255.255.255, ::, ::1, fc00::/7, fe80::/10, ff00::/8, and IPv4-mapped/compatible IPv6 of any of those.
- `safeFetch(url: string, opts: { maxBytes: number; timeoutMs: number; accept: string; lookup?: (host: string) => Promise<string[]> }): Promise<{ status: number; headers: Headers-like; body: Buffer; finalUrl: string }>` — throws `SafeFetchError` (code: 'scheme' | 'port' | 'private' | 'redirects' | 'too_large' | 'timeout' | 'http') — uses node `http`/`https` `request` with a custom `lookup` that returns only the pre-vetted address (no second resolution), `servername` for TLS, manual redirects (≤ 3, each re-vetted), streaming byte cap, total timeout.
- `extractOgImage(html: string, baseUrl: string): string | null` — `og:image`, then `og:image:url`, then `twitter:image` (property or name), resolved against baseUrl, http(s) only.
- `FeedPoller.discoverImages(limit = 15): Promise<void>` — called at the end of `refreshAll()`; items with `image_url IS NULL AND image_checked = 0`, newest first; fetch article page (1 MB, 5 s, `text/html`), set `image_url` if found; always set `image_checked = 1`; never throws.
- `MediaStore(dir: string, fetcher = safeFetch, now = Date.now)`: `get(itemId: string, imageUrl: string): Promise<{ contentType: string; body: Buffer } | null>` — cache hit from disk (`<sha1(itemId)>.bin` + `.json` meta); miss → safeFetch (3 MB, 8 s, `image/*`), validate header type in the allowed list AND magic bytes (jpeg FF D8 FF; png 89 50 4E 47 0D 0A 1A 0A; gif 47 49 46 38; webp RIFF….WEBP; avif `ftypavif`/`ftypavis` at offset 4); failures cached as negative for 1 h; `purge(maxAgeMs = 7 days)`.
- Route `GET /api/media/:id` (requireSession): look up the item's `image_url` in `feed_items` (404 JSON if none), `MediaStore.get`, answer body with its `Content-Type`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, max-age=604800` (overriding the `/api/*` no-store middleware for this path only); 404 on failure.

- [ ] Step 1: failing tests (no real network: inject `lookup` and use a local `http.createServer` on 127.0.0.1 only where the test explicitly allows it via an injected address check, or stub): every Review Focus 1 case refused with the right code; redirect public→private refused; > maxBytes aborted; timeout; `extractOgImage` cases (property/name order, relative URL, javascript: rejected); MediaStore accepts a real PNG/JPEG/WEBP header, refuses SVG, HTML-as-jpeg, oversize; cache hit avoids a second fetch; negative cache; purge removes old files; route: 401 without session, 404 unknown id, 200 with type + cache header; discovery sets `image_checked` and caps at 15.
- [ ] Step 2–4: run → FAIL; implement; run → PASS.
- [ ] Step 5: commit `feat: safe image discovery and media relay`.

### Task 5: Server wiring — topics and une over the API

**Files:** Modify `shared/types.ts` (`NewsTopic`, `DashboardState.news`, `une`, `StreamMessage`), `server/feeds/poller.ts` (`snapshot()` → `{ news, une, feedErrors }` via `buildTopics` / `pickUne`, 30 per category after une computed on all 72 h topics), `server/index.ts`, `server/stream.ts`, `web/api.ts`/`web/App.tsx` (merge of the `news` message incl. `une`), `web/testing/state.ts`; Tests accordingly.

**Interfaces:** `FeedPoller.snapshot(perCategory = 30): { news: Record<NewsCategory, NewsTopic[]>; une: string[]; feedErrors: FeedError[] }`. Remove `headlineKey` dedupe (replaced by grouping) and its tests, keeping equivalent coverage in Task 3 tests.

- [ ] Step 1: failing tests: `/api/state` returns topics with tags/score/image and `une`; a une topic beyond the first 30 by date is still in `une`; SSE `news` carries `une`; client state merge stores `une`.
- [ ] Step 2–4: run → FAIL; implement; run → PASS (+ typecheck).
- [ ] Step 5: commit `feat: serve news topics and the une`.

### Task 6: Front — logbook Veille page, overview, badge

**Files:** Create `web/components/NewsTags.tsx`, `web/components/NewsThumb.tsx`, `web/components/TopicRow.tsx`, `web/components/UneCard.tsx`, `web/lib/days.ts`; Modify `web/pages/VeillePage.tsx`, `web/pages/Overview.tsx`, `web/components/NewsColumn.tsx` (or replace), `web/lib/navBadges.ts`, `web/theme.css`; Tests next to each.

**Interfaces:**
- `dayBucket(ts: number, now: number): 'today' | 'yesterday' | 'older'` — Europe/Paris calendar days (use `Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' })`).
- `NewsThumb({ topic, size })` — `<img src={topic.image} loading="lazy" width height alt="">` in a fixed-ratio box; on `error` or null image → CSS fallback with the source initials on the category colour.
- `TopicRow({ topic, now, variant: 'compact' | 'full' | 'featured' })` — title link (new tab, http(s) re-check as today), summary (2-line clamp, full/featured), meta « source (+ N) · il y a … », `NewsTags`, liseré when `important`.
- `UneCard({ topic, now, lead })` — big image (lead card wider), tags, title, summary, sources.
- Veille page: « À la une » row (from `state.une`, hidden when empty) + two columns Web/Cyber, topics minus une ids, day separators « Aujourd'hui » / « Hier » / « Plus ancien », up to 30, internal scroll.
- Overview: two columns; first row = best-scored topic of the last 24 h in the category (else newest), `featured` variant; then compact rows; 7 topics per column with agents, 13 without.
- `navBadges(...).veille` = topics with `important` and `now - publishedAt < 24 h`.

- [ ] Step 1: failing tests: dayBucket at Paris midnight boundaries (incl. a UTC time on the previous Paris day); thumb fallback on null and on `error` event; tags render with tone classes; une hidden when empty, une topics not repeated in columns; separators appear in order; overview shows 7/13 with the featured first row; badge counts important < 24 h; titles stay text (`<img onerror>` title renders as text).
- [ ] Step 2–4: run → FAIL; implement (use the `frontend-design` skill, existing look); run → PASS; build.
- [ ] Step 5: visual check in the built-in browser (`PORT=3001 npm run dev` with a throwaway dev hash in env, real feeds): Veille and overview at 1440×900, 1920×1080, 375×812, with and without agents; overview has no page scroll; thumbnails don't shift layout. List screenshot paths in the report.
- [ ] Step 6: commit `feat: logbook veille page with une, thumbnails and tags`.
