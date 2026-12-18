import type { LinkGroup, MonitorStatus, VpsPoint, VpsSnapshot } from '../../shared/types';

export type DotState = 'up' | 'down' | 'unknown';
interface Dot { name: string; state: DotState; detail: string; monitor?: MonitorStatus }

/**
 * One dot per monitored site: first the monitors named in the links (in link order), then any
 * other monitor Kuma reports. `null` or `[]` (Kuma unreachable or nothing parsed) → all unknown.
 */
export function monitorDots(monitors: MonitorStatus[] | null, links: LinkGroup[]): Dot[] {
  const known = monitors && monitors.length > 0 ? monitors : null;
  const byName = new Map((known ?? []).map((m) => [m.name, m]));
  const linked = [...new Set(links.flatMap((g) => g.links.flatMap((l) => (l.monitor ? [l.monitor] : []))))];
  const extra = (known ?? []).map((m) => m.name).filter((n) => !linked.includes(n));

  return [...linked, ...extra].map((name) => {
    const m = byName.get(name);
    if (!m) return { name, state: 'unknown', detail: known ? 'pas de sonde dans Uptime Kuma' : 'état inconnu' };
    const parts = [m.up ? 'en ligne' : 'hors ligne'];
    if (m.responseMs !== undefined) parts.push(`${Math.round(m.responseMs)} ms`);
    if (m.certDays !== undefined) parts.push(`certificat ${Math.floor(m.certDays)} j`);
    return { name, state: m.up ? 'up' : 'down', detail: parts.join(', '), monitor: m };
  });
}

export const level = (pct: number) => (pct >= 90 ? 'crit' : pct >= 75 ? 'warn' : 'ok');

function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  return days >= 1 ? `up ${days}j` : `up ${Math.floor(seconds / 3600)}h`;
}

const SPARK_W = 72;
const SPARK_H = 16;
const SPARK_POINTS = 48;

/** Averages the history into at most SPARK_POINTS buckets so 1 h of 10 s samples reads as a line, not noise. */
export function downsample(history: VpsPoint[], max = SPARK_POINTS): VpsPoint[] {
  if (history.length <= max) return history;
  const size = history.length / max;
  return Array.from({ length: max }, (_, i) => {
    const bucket = history.slice(Math.floor(i * size), Math.floor((i + 1) * size));
    const avg = (k: 'cpu' | 'mem') => bucket.reduce((sum, p) => sum + p[k], 0) / bucket.length;
    return { ts: bucket[bucket.length - 1]!.ts, cpu: avg('cpu'), mem: avg('mem') };
  });
}

type Series = 'cpu' | 'mem';

function points(history: VpsPoint[], key: Series, width: number, height: number): string {
  const step = width / (history.length - 1);
  return history
    .map((p, i) => {
      const y = height - (Math.min(Math.max(p[key], 0), 100) / 100) * (height - 1) - 0.5;
      return `${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

interface SparklineProps {
  history: VpsPoint[];
  /** Drawn in this order (the last one on top). */
  series?: Series[];
  width?: number;
  height?: number;
}

/** The last hour as a line on a 0–100 % scale; nothing until two samples are known. */
export function Sparkline({ history, series = ['mem', 'cpu'], width = SPARK_W, height = SPARK_H }: SparklineProps) {
  if (history.length < 2) return null;
  const line = downsample(history);
  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height}
      preserveAspectRatio="none" aria-hidden="true">
      {series.map((key) => <polyline key={key} className={`spark-${key}`} points={points(line, key, width, height)} />)}
    </svg>
  );
}

function Metric({ label, pct }: { label: string; pct: number }) {
  return (
    <span className="metric" data-level={level(pct)}>
      <span className="metric-label">{label}</span>
      <span className="metric-value">{Math.round(pct)}%</span>
    </span>
  );
}

interface Props { monitors: MonitorStatus[] | null; vps: VpsSnapshot | null; links: LinkGroup[] }

export function StatusBar({ monitors, vps, links }: Props) {
  const dots = monitorDots(monitors, links);
  const unknown = !monitors || monitors.length === 0;

  return (
    <div className="status">
      <ul className="sites" aria-label="État des sites">
        {dots.map((d) => (
          <li key={d.name} className="site" data-state={d.state} title={`${d.name} : ${d.detail}`}>
            <span className="site-name">{d.name}</span>
          </li>
        ))}
        {unknown && <li className="sites-unknown">état inconnu</li>}
      </ul>

      <div className="vps" aria-label="État du VPS" role="group">
        <span className="vps-label">vps</span>
        {vps ? (
          <>
            <Metric label="cpu" pct={vps.cpuPct} />
            <Sparkline history={vps.history} />
            <Metric label="ram" pct={vps.memPct} />
            <Metric label="disk" pct={vps.diskPct} />
            <span className="vps-uptime" title={`charge ${vps.load1.toFixed(2)}`}>{uptime(vps.uptimeS)}</span>
          </>
        ) : (
          <span className="vps-off">indisponible</span>
        )}
      </div>
    </div>
  );
}
