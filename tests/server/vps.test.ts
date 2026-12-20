import { describe, expect, it } from 'vitest';
import { parseCpuLine, parseLoadavg, parseMeminfo, parseUptime, VpsSampler } from '../../server/vps/metrics.js';

const MEMINFO = `MemTotal:        8000000 kB
MemFree:          500000 kB
MemAvailable:    2000000 kB
Buffers:          100000 kB
Cached:          1500000 kB
`;
const stat = (idle: number, user: number) =>
  `cpu  ${user} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 ${user} 0 0 ${idle} 0 0 0 0 0 0\nintr 1\n`;

function files(over: Record<string, string> = {}) {
  const base: Record<string, string> = {
    '/p/meminfo': MEMINFO, '/p/stat': stat(900, 100), '/p/loadavg': '0.52 0.40 0.30 1/200 999\n', '/p/uptime': '3600.55 7000.10\n',
    ...over,
  };
  return async (path: string) => {
    const v = base[path];
    if (v === undefined) throw new Error(`ENOENT ${path}`);
    return v;
  };
}
const statfs = async () => ({ blocks: 1000, bfree: 400, bavail: 400, bsize: 4096 });

describe('parsers', () => {
  it('parseMeminfo', () => {
    expect(parseMeminfo(MEMINFO)).toEqual({ totalKb: 8000000, availableKb: 2000000 });
  });
  it('parseMeminfo throws on missing fields', () => {
    expect(() => parseMeminfo('Foo: 1 kB')).toThrow();
  });
  it('parseCpuLine sums busy+idle, idle includes iowait', () => {
    const text = 'cpu  100 10 50 800 40 5 5 2 0 0\ncpu0 1 1 1 1 1 1 1 1 0 0\n';
    expect(parseCpuLine(text)).toEqual({ idle: 840, total: 1012 });
  });
  it('parseCpuLine throws without aggregate line', () => {
    expect(() => parseCpuLine('intr 1')).toThrow();
  });
  it('parseLoadavg returns the 1-min value', () => {
    expect(parseLoadavg('1.25 0.50 0.10 1/100 42')).toBe(1.25);
  });
  it('parseUptime returns integer seconds', () => {
    expect(parseUptime('12345.99 100.0')).toBe(12345);
  });
});

describe('VpsSampler', () => {
  it('first sample has cpuPct 0 and computes mem/disk/load/uptime', async () => {
    const s = new VpsSampler({ procDir: '/p', diskPath: '/d', readFile: files(), statfs, now: () => 1000 });
    expect(s.latest()).toBeNull();
    const snap = await s.sample();
    expect(snap).toMatchObject({ cpuPct: 0, memPct: 75, diskPct: 60, load1: 0.52, uptimeS: 3600 });
    expect(snap.history).toEqual([{ ts: 1000, cpu: 0, mem: 75 }]);
    expect(s.latest()).toEqual(snap);
  });

  it('computes CPU % from the delta between two samples', async () => {
    let cur = stat(900, 100);
    const read = async (p: string) => (p === '/p/stat' ? cur : files()(p));
    const s = new VpsSampler({ procDir: '/p', diskPath: '/d', readFile: read, statfs, now: () => 1 });
    await s.sample();
    cur = stat(950, 150); // +50 idle, +50 busy -> 50 %
    expect((await s.sample()).cpuPct).toBe(50);
    cur = stat(1050, 150); // +100 idle only -> 0 %
    expect((await s.sample()).cpuPct).toBe(0);
  });

  it('rounds to one decimal', async () => {
    let cur = stat(900, 100);
    const read = async (p: string) => (p === '/p/stat' ? cur : files()(p));
    const s = new VpsSampler({ procDir: '/p', diskPath: '/d', readFile: read, statfs, now: () => 1 });
    await s.sample();
    cur = stat(1000, 101); // 1 busy of 101 -> 0.99 %
    expect((await s.sample()).cpuPct).toBe(1);
  });

  it('caps history at 360 points', async () => {
    let t = 0;
    const s = new VpsSampler({ procDir: '/p', diskPath: '/d', readFile: files(), statfs, now: () => ++t });
    for (let i = 0; i < 400; i++) await s.sample();
    const snap = s.latest()!;
    expect(snap.history).toHaveLength(360);
    expect(snap.history[359]!.ts).toBe(400);
    expect(snap.history[0]!.ts).toBe(41);
  });

  it('rejects when /proc is missing and keeps latest null', async () => {
    const s = new VpsSampler({ procDir: '/nope', diskPath: '/d', readFile: files(), statfs });
    await expect(s.sample()).rejects.toThrow();
    expect(s.latest()).toBeNull();
  });
});
