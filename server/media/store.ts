import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeFetch, type SafeFetch } from './safeFetch.js';

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 8_000;
const NEGATIVE_TTL_MS = 3_600_000;
export const MEDIA_MAX_AGE_MS = 7 * 86_400_000;
/** Disk budget of the cache: beyond it, the oldest files go first. */
export const MEDIA_MAX_TOTAL_BYTES = 300 * 1024 * 1024;

export interface Media { contentType: string; body: Buffer }

type Meta =
  | { ok: true; imageUrl: string; contentType: string; savedAt: number }
  | { ok: false; imageUrl: string; failedAt: number };

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

const startsWith = (b: Buffer, bytes: number[], at = 0) => b.length >= at + bytes.length && bytes.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The image type the first bytes prove, among the allowed ones (SVG and everything else: null). */
function sniff(b: Buffer): string | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, ascii('GIF8'))) return 'image/gif';
  if (startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(b, ascii('ftypavif'), 4) || startsWith(b, ascii('ftypavis'), 4)) return 'image/avif';
  return null;
}

/**
 * Same-origin relay for article images (spec §7): each item's image is fetched once with the safe
 * fetcher, validated (declared type AND signature), kept on disk for 7 days. Failures are
 * remembered for 1 h so a broken image is not refetched on every page view.
 */
export class MediaStore {
  private readonly inflight = new Map<string, Promise<Media | null>>();

  constructor(
    private readonly dir: string,
    private readonly fetcher: SafeFetch = safeFetch,
    private readonly now: () => number = Date.now,
  ) {}

  get(itemId: string, imageUrl: string): Promise<Media | null> {
    // File names come from the item id only, never from the (untrusted) URL.
    const key = createHash('sha1').update(itemId).digest('hex');
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.load(key, imageUrl).finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return pending;
  }

  private async load(key: string, imageUrl: string): Promise<Media | null> {
    const meta = await this.readMeta(key);
    if (meta && meta.imageUrl === imageUrl) {
      if (!meta.ok && this.now() - meta.failedAt < NEGATIVE_TTL_MS) return null;
      if (meta.ok && this.now() - meta.savedAt < MEDIA_MAX_AGE_MS) {
        const body = await readFile(join(this.dir, `${key}.bin`)).catch(() => null);
        if (body) return { contentType: meta.contentType, body };
      }
    }
    const media = await this.fetchImage(imageUrl);
    try {
      await mkdir(this.dir, { recursive: true });
      if (media) {
        await this.writeAtomic(`${key}.bin`, media.body);
        await this.writeAtomic(`${key}.json`, JSON.stringify({ ok: true, imageUrl, contentType: media.contentType, savedAt: this.now() } satisfies Meta));
      } else {
        await unlink(join(this.dir, `${key}.bin`)).catch(() => {});
        await this.writeAtomic(`${key}.json`, JSON.stringify({ ok: false, imageUrl, failedAt: this.now() } satisfies Meta));
      }
    } catch (err) {
      console.error('[media:store]', err instanceof Error ? err.message : err);
    }
    return media;
  }

  private async fetchImage(imageUrl: string): Promise<Media | null> {
    try {
      const res = await this.fetcher(imageUrl, { maxBytes: MAX_BYTES, timeoutMs: TIMEOUT_MS, accept: 'image/*' });
      const declared = (res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      const actual = sniff(res.body);
      if (!ALLOWED.has(declared) || actual === null) return null;
      // Served with the type the bytes prove (a webp labelled image/jpeg is still a webp).
      return { contentType: actual, body: res.body };
    } catch {
      return null;
    }
  }

  private async readMeta(key: string): Promise<Meta | null> {
    try {
      const meta = JSON.parse(await readFile(join(this.dir, `${key}.json`), 'utf8')) as Meta;
      return typeof meta === 'object' && meta !== null && typeof meta.imageUrl === 'string' ? meta : null;
    } catch {
      return null;
    }
  }

  private async writeAtomic(name: string, data: Buffer | string): Promise<void> {
    const tmp = join(this.dir, `${name}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      await writeFile(tmp, data);
      await rename(tmp, join(this.dir, name));
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
  }

  /**
   * Deletes cached files (images, markers, stray temp files) older than `maxAgeMs`, then the oldest
   * ones until the total is within `maxTotalBytes`. Never throws.
   */
  async purge(maxAgeMs = MEDIA_MAX_AGE_MS, maxTotalBytes = MEDIA_MAX_TOTAL_BYTES): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return;
    }
    const cutoff = this.now() - maxAgeMs;
    const kept: { file: string; size: number; mtimeMs: number }[] = [];
    for (const name of names) {
      if (!/\.(bin|json|tmp)$/.test(name)) continue;
      const file = join(this.dir, name);
      try {
        const { mtimeMs, size } = await stat(file);
        if (mtimeMs < cutoff) await unlink(file);
        else kept.push({ file, size, mtimeMs });
      } catch {
        // Gone meanwhile or unreadable: nothing to do.
      }
    }
    let total = kept.reduce((sum, f) => sum + f.size, 0);
    for (const f of kept.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (total <= maxTotalBytes) break;
      try {
        await unlink(f.file);
      } catch {
        // Already gone: its bytes are freed either way.
      }
      total -= f.size;
    }
  }
}
