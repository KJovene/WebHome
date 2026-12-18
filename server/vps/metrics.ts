import { readFile as fsReadFile, statfs as fsStatfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { VpsPoint, VpsSnapshot } from '../../shared/types.js';
import { VPS_HISTORY_LIMIT } from '../../shared/vps.js';

export const HISTORY_LIMIT = VPS_HISTORY_LIMIT;

export function parseMeminfo(text: string): { totalKb: number; availableKb: number } {
  const field = (name: string): number => {
    const m = new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text);
    if (!m) throw new Error(`meminfo: missing ${name}`);
    return Number(m[1]);
  };
  return { totalKb: field('MemTotal'), availableKb: field('MemAvailable') };
}

/** Aggregate "cpu" line of /proc/stat. idle includes iowait; total sums user..steal (guest is already in user). */
export function parseCpuLine(text: string): { idle: number; total: number } {
  const line = text.split('\n').find((l) => /^cpu\s/.test(l));
  if (!line) throw new Error('stat: no aggregate cpu line');
  const n = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (n.length < 5 || n.some((x) => !Number.isFinite(x))) throw new Error('stat: malformed cpu line');
  return { idle: (n[3] ?? 0) + (n[4] ?? 0), total: n.reduce((a, b) => a + b, 0) };
}

export function parseLoadavg(text: string): number {
  const v = Number(text.trim().split(/\s+/)[0]);
  if (!Number.isFinite(v)) throw new Error('loadavg: malformed');
  return v;
}

export function parseUptime(text: string): number {
  const v = Number(text.trim().split(/\s+/)[0]);
  if (!Number.isFinite(v)) throw new Error('uptime: malformed');
  return Math.floor(v);
}

export interface StatfsResult { blocks: number; bfree: number; bavail: number; bsize: number }

export interface VpsSamplerOpts {
  procDir?: string;
  diskPath: string;
  readFile?: (path: string) => Promise<string>;
  statfs?: (path: string) => Promise<StatfsResult>;
  now?: () => number;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
const clampPct = (x: number): number => round1(Math.min(100, Math.max(0, x)));

export class VpsSampler {
  private readonly procDir: string;
  private readonly diskPath: string;
  private readonly readFile: (path: string) => Promise<string>;
  private readonly statfs: (path: string) => Promise<StatfsResult>;
  private readonly now: () => number;
  private prevCpu: { idle: number; total: number } | null = null;
  private history: VpsPoint[] = [];
  private last: VpsSnapshot | null = null;

  constructor(opts: VpsSamplerOpts) {
    this.procDir = opts.procDir ?? '/proc';
    this.diskPath = opts.diskPath;
    this.readFile = opts.readFile ?? ((p) => fsReadFile(p, 'utf8'));
    this.statfs = opts.statfs ?? (async (p) => {
      const s = await fsStatfs(p);
      return { blocks: Number(s.blocks), bfree: Number(s.bfree), bavail: Number(s.bavail), bsize: Number(s.bsize) };
    });
    this.now = opts.now ?? Date.now;
  }

  async sample(): Promise<VpsSnapshot> {
    const p = (f: string): string => join(this.procDir, f);
    const [mem, stat, load, up, disk] = await Promise.all([
      this.readFile(p('meminfo')), this.readFile(p('stat')), this.readFile(p('loadavg')), this.readFile(p('uptime')),
      this.statfs(this.diskPath),
    ]);

    const cpu = parseCpuLine(stat);
    let cpuPct = 0;
    if (this.prevCpu) {
      const dTotal = cpu.total - this.prevCpu.total;
      const dIdle = cpu.idle - this.prevCpu.idle;
      if (dTotal > 0) cpuPct = clampPct((1 - dIdle / dTotal) * 100);
    }
    this.prevCpu = cpu;

    const { totalKb, availableKb } = parseMeminfo(mem);
    const memPct = totalKb > 0 ? clampPct((1 - availableKb / totalKb) * 100) : 0;

    // df-style: used / (used + available to unprivileged users)
    const used = disk.blocks - disk.bfree;
    const denom = used + disk.bavail;
    const diskPct = denom > 0 ? clampPct((used / denom) * 100) : 0;

    this.history.push({ ts: this.now(), cpu: cpuPct, mem: memPct });
    if (this.history.length > HISTORY_LIMIT) this.history = this.history.slice(-HISTORY_LIMIT);

    this.last = { cpuPct, memPct, diskPct, load1: parseLoadavg(load), uptimeS: parseUptime(up), history: [...this.history] };
    return this.last;
  }

  latest(): VpsSnapshot | null {
    return this.last;
  }
}
