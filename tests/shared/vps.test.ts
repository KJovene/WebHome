import { describe, expect, it } from 'vitest';
import { VPS_HISTORY_LIMIT, mergeVps, vpsForStream } from '../../shared/vps.js';
import type { VpsSnapshot } from '../../shared/types.js';

const point = (ts: number) => ({ ts, cpu: ts % 100, mem: 50 });
const snap = (history: VpsSnapshot['history'], cpuPct = 10): VpsSnapshot =>
  ({ cpuPct, memPct: 50, diskPct: 40, load1: 0.2, uptimeS: 100, history });

describe('vpsForStream', () => {
  it('keeps the snapshot fields and only the newest point', () => {
    const full = snap([point(1), point(2), point(3)]);
    expect(vpsForStream(full)).toEqual({ ...full, history: [point(3)] });
    expect(full.history).toHaveLength(3);
    expect(vpsForStream(snap([])).history).toEqual([]);
  });
});

describe('mergeVps (client side)', () => {
  it('appends the streamed point and takes the new current values', () => {
    const merged = mergeVps(snap([point(1), point(2)]), snap([point(3)], 77));
    expect(merged.history).toEqual([point(1), point(2), point(3)]);
    expect(merged.cpuPct).toBe(77);
  });

  it('caps the buffer at 360 points, dropping the oldest', () => {
    expect(VPS_HISTORY_LIMIT).toBe(360);
    const full = snap(Array.from({ length: 360 }, (_, i) => point(i + 1)));
    const merged = mergeVps(full, snap([point(361)]));
    expect(merged.history).toHaveLength(360);
    expect(merged.history[0]).toEqual(point(2));
    expect(merged.history[359]).toEqual(point(361));
  });

  it('ignores a point already on screen (replayed after a reconnection)', () => {
    const prev = snap([point(1), point(2)]);
    expect(mergeVps(prev, snap([point(2)])).history).toEqual([point(1), point(2)]);
    expect(mergeVps(prev, snap([point(1)])).history).toEqual([point(1), point(2)]);
  });

  it('starts from the streamed snapshot when nothing was on screen', () => {
    const next = snap([point(5)]);
    expect(mergeVps(null, next)).toEqual(next);
  });
});
