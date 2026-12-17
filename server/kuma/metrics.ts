import type { MonitorStatus } from '../../shared/types.js';

const TIMEOUT_MS = 5000;
// name{labels} value   — label values may contain escaped \" and \\ .
const LINE = /^([A-Za-z_:][A-Za-z0-9_:]*)\{((?:[^"}\\]|"(?:[^"\\]|\\.)*")*)\}\s+(\S+)/;
const LABEL = /([A-Za-z_][A-Za-z0-9_]*)="((?:[^"\\]|\\.)*)"/g;

function unescapeLabel(v: string): string {
  return v.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
}

/** Parse Uptime Kuma's Prometheus text exposition into one MonitorStatus per monitor_name. */
export function parseKumaMetrics(text: string): MonitorStatus[] {
  const byName = new Map<string, MonitorStatus>();
  for (const raw of text.split('\n')) {
    if (!raw.startsWith('monitor_')) continue;
    const m = LINE.exec(raw);
    if (!m) continue;
    const [, metric, labelText, valueText] = m;
    if (metric !== 'monitor_status' && metric !== 'monitor_response_time' && metric !== 'monitor_cert_days_remaining') continue;
    let name: string | undefined;
    for (const l of labelText!.matchAll(LABEL)) if (l[1] === 'monitor_name') name = unescapeLabel(l[2]!);
    const value = Number(valueText);
    if (name === undefined || !Number.isFinite(value)) continue;

    let entry = byName.get(name);
    if (metric === 'monitor_status') {
      if (!entry) { entry = { name, up: value === 1 }; byName.set(name, entry); } else entry.up = value === 1;
    } else {
      if (!entry) continue; // status line defines the monitor; metrics for unknown monitors are ignored
      if (metric === 'monitor_response_time' && value >= 0) entry.responseMs = value;
      if (metric === 'monitor_cert_days_remaining') { entry.certDays = value; }
    }
  }
  return [...byName.values()];
}

export class KumaPoller {
  private last: MonitorStatus[] | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly url?: string,
    private readonly apiKey?: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** null on any failure (no URL, non-2xx, network, timeout): never stale data. */
  async poll(): Promise<MonitorStatus[] | null> {
    if (!this.url) return this.fail('no Kuma URL configured');
    try {
      const res = await this.fetchFn(`${this.url.replace(/\/+$/, '')}/metrics`, {
        headers: { Authorization: `Basic ${Buffer.from(`:${this.apiKey ?? ''}`).toString('base64')}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return this.fail(`HTTP ${res.status}`);
      this.last = parseKumaMetrics(await res.text());
      this.lastError = null;
      return this.last;
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  latest(): MonitorStatus[] | null {
    return this.last;
  }

  private fail(reason: string): null {
    this.last = null;
    if (reason !== this.lastError) {
      this.lastError = reason;
      console.error('Kuma poll failed:', reason);
    }
    return null;
  }
}
