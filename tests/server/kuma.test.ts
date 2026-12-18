import { describe, expect, it, vi } from 'vitest';
import { KumaPoller, parseKumaMetrics } from '../../server/kuma/metrics.js';

const L = (id: number, name: string, extra = '') =>
  `{monitor_id="${id}",monitor_name="${name}",monitor_type="http",monitor_url="https://x.fr",monitor_hostname="null",monitor_port="null"${extra}}`;

const FIXTURE = `# HELP monitor_status Monitor Status (1 = UP, 0= DOWN, 2= PENDING, 3= MAINTENANCE)
# TYPE monitor_status gauge
monitor_status${L(1, 'Portfolio')} 1
monitor_status${L(2, 'API')} 0
monitor_status${L(3, 'Blog')} 2
monitor_status${L(4, 'Backup')} 3
# HELP monitor_response_time Monitor Response Time (ms)
# TYPE monitor_response_time gauge
monitor_response_time${L(1, 'Portfolio')} 123
monitor_response_time${L(2, 'API')} -1
monitor_response_time${L(3, 'Blog')} 40
# TYPE monitor_cert_days_remaining gauge
monitor_cert_days_remaining${L(1, 'Portfolio')} 54
monitor_cert_is_valid${L(1, 'Portfolio')} 1
process_cpu_seconds_total 12.5
nodejs_heap_size_total_bytes 1000
`;

describe('parseKumaMetrics', () => {
  it('parses the fixture in order of first appearance', () => {
    expect(parseKumaMetrics(FIXTURE)).toEqual([
      { name: 'Portfolio', up: true, responseMs: 123, certDays: 54 },
      { name: 'API', up: false },
      { name: 'Blog', up: false, responseMs: 40 },
      { name: 'Backup', up: false },
    ]);
  });

  it('handles escaped quotes and backslashes in label values', () => {
    const text = `monitor_status{monitor_id="1",monitor_name="My \\"site\\" \\\\ ok",monitor_type="http"} 1\n`;
    expect(parseKumaMetrics(text)).toEqual([{ name: 'My "site" \\ ok', up: true }]);
  });

  it('ignores unrelated metrics and returns [] for empty text', () => {
    expect(parseKumaMetrics('process_cpu_seconds_total 1\n')).toEqual([]);
    expect(parseKumaMetrics('')).toEqual([]);
  });
});

const ok = (body: string) => new Response(body, { status: 200 });

describe('KumaPoller', () => {
  it('sends Basic auth with empty user and the API key, to /metrics', async () => {
    const f = vi.fn(async () => ok(FIXTURE));
    const p = new KumaPoller('https://kuma.example/', 'secret', f as unknown as typeof fetch);
    const res = await p.poll();
    expect(res?.length).toBe(4);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://kuma.example/metrics');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from(':secret').toString('base64')}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(p.latest()).toEqual(res);
  });

  it('returns null on 401 and does not keep stale data', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let status = 200;
    const f = async () => (status === 200 ? ok(FIXTURE) : new Response('no', { status }));
    const p = new KumaPoller('https://k', 'key', f as unknown as typeof fetch);
    expect(await p.poll()).not.toBeNull();
    status = 401;
    expect(await p.poll()).toBeNull();
    expect(p.latest()).toBeNull();
    await p.poll();
    expect(errors).toHaveBeenCalledTimes(1); // same error not logged twice
    errors.mockRestore();
  });

  it('returns null on timeout / network error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = async () => { throw new DOMException('timed out', 'TimeoutError'); };
    const p = new KumaPoller('https://k', 'key', f as unknown as typeof fetch);
    expect(await p.poll()).toBeNull();
    expect(p.latest()).toBeNull();
    errors.mockRestore();
  });

  it('returns null without calling fetch when no URL is configured', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = vi.fn();
    const p = new KumaPoller(undefined, 'key', f as unknown as typeof fetch);
    expect(await p.poll()).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith('Kuma poll failed:', 'no Kuma URL configured');
    errors.mockRestore();
  });
});
