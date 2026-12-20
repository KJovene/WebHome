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

// image/jpg and image/pjpeg are what some servers call a JPEG; the signature must still say JPEG, and it is served as image/jpeg.
const ALLOWED = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
/** Smaller than this (either side) is a tracking pixel or a spacer, not an article image: the initials fallback does better. */
const MIN_SIDE = 32;
/** JPEG segments read while looking for the frame header (SOFn); bounds the scan. */
const MAX_JPEG_SEGMENTS = 64;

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

/** Pixel size from the header alone; null when it is not where it should be (truncated, AVIF, unknown). */
function dimensions(b: Buffer, type: string): { width: number; height: number } | null {
  if (type === 'image/png') {
    return b.length >= 24 && startsWith(b, ascii('IHDR'), 12) ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null;
  }
  if (type === 'image/gif') return b.length >= 10 ? { width: b.readUInt16LE(6), height: b.readUInt16LE(8) } : null;
  if (type === 'image/webp') {
    if (startsWith(b, ascii('VP8X'), 12) && b.length >= 30) return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (startsWith(b, ascii('VP8L'), 12) && b.length >= 25 && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (startsWith(b, ascii('VP8 '), 12) && b.length >= 30 && startsWith(b, [0x9d, 0x01, 0x2a], 23)) {
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
    return null;
  }
  if (type === 'image/jpeg') {
    let at = 2;
    for (let n = 0; n < MAX_JPEG_SEGMENTS && at + 4 <= b.length; n++) {
      if (b[at] !== 0xff) return null;
      const marker = b[at + 1]!;
      if (marker === 0xff) { at += 1; continue; } // fill byte
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; } // no length
      if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan: no frame header found
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return at + 9 <= b.length ? { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) } : null;
      at += 2 + b.readUInt16BE(at + 2);
    }
  }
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
      const size = dimensions(res.body, actual);
      if (size && (size.width < MIN_SIDE || size.height < MIN_SIDE)) return null;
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
