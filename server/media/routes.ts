import { Hono, type MiddlewareHandler } from 'hono';
import type { Db } from '../db.js';
import type { MediaStore } from './store.js';

/** Prefix of the image relay: app.ts lets its 200 answers keep their own cache and CSP headers. */
export const MEDIA_PATH_PREFIX = '/api/media/';
/** Opened directly, a relayed image still can't run anything. */
export const MEDIA_CSP = "default-src 'none'; sandbox";
/** Public article images are not sensitive (spec §6.1): the browser may keep them 7 days. */
export const MEDIA_CACHE_CONTROL = 'private, max-age=604800';

/** Item ids are sha1(link) in hex (feeds/parse.ts). */
const ITEM_ID = /^[0-9a-f]{40}$/;

export function createMediaRoutes({ db, media, requireSession }: { db: Db; media: MediaStore; requireSession: MiddlewareHandler }): Hono {
  const routes = new Hono();
  const imageOf = db.prepare('SELECT image_url FROM feed_items WHERE id = ? AND image_url IS NOT NULL LIMIT 1');

  routes.get('/media/:id', requireSession, async (c) => {
    const id = c.req.param('id');
    const row = ITEM_ID.test(id) ? (imageOf.get(id) as { image_url: string } | undefined) : undefined;
    const found = row ? await media.get(id, row.image_url) : null;
    if (!found) return c.json({ error: 'not_found' }, 404);
    // No copy: a Buffer is a Uint8Array (over a plain ArrayBuffer, never a shared one, here).
    return c.body(found.body as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': found.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': MEDIA_CSP,
      'Cache-Control': MEDIA_CACHE_CONTROL,
    });
  });

  return routes;
}
