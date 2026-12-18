import type { VpsSnapshot } from './types.js';

export const VPS_HISTORY_LIMIT = 360; // 1 h at one sample every 10 s

/** What the SSE `vps` message carries: the snapshot with only its newest history point. */
export function vpsForStream(vps: VpsSnapshot): VpsSnapshot {
  return { ...vps, history: vps.history.slice(-1) };
}

/**
 * Applies a streamed snapshot (newest point only) to the one on screen: its points newer than the
 * buffer are appended, capped at VPS_HISTORY_LIMIT. Older or repeated points (replayed after a
 * reconnection) are ignored.
 */
export function mergeVps(prev: VpsSnapshot | null, next: VpsSnapshot): VpsSnapshot {
  if (!prev) return next;
  const lastTs = prev.history.length > 0 ? prev.history[prev.history.length - 1]!.ts : -Infinity;
  const fresh = next.history.filter((p) => p.ts > lastTs);
  return { ...next, history: [...prev.history, ...fresh].slice(-VPS_HISTORY_LIMIT) };
}
