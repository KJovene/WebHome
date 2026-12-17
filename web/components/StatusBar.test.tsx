import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { LinkGroup, MonitorStatus, VpsSnapshot } from '../../shared/types';
import { StatusBar, downsample } from './StatusBar';

const links: LinkGroup[] = [
  { title: 'Mes sites', links: [
    { label: 'Portfolio', url: 'https://kevinjovene.fr', monitor: 'Portfolio' },
    { label: 'CyberLab', url: 'https://cyberlab.kevinjovene.fr', monitor: 'CyberLab' },
  ] },
  { title: 'Outils', links: [{ label: 'GitHub', url: 'https://github.com' }] },
];

const vps: VpsSnapshot = {
  cpuPct: 12.4, memPct: 41, diskPct: 31.2, load1: 0.3, uptimeS: 9 * 86400 + 3600,
  history: [{ ts: 1, cpu: 10, mem: 40 }, { ts: 2, cpu: 30, mem: 41 }, { ts: 3, cpu: 12, mem: 41 }],
};

const dot = (name: string) => screen.getByText(name).closest('[data-state]')!.getAttribute('data-state');

describe('StatusBar', () => {
  it('shows « état inconnu » with grey dots when monitors is null', () => {
    render(<StatusBar monitors={null} vps={null} links={links} />);
    expect(screen.getByText('état inconnu')).toBeTruthy();
    expect(dot('Portfolio')).toBe('unknown');
    expect(dot('CyberLab')).toBe('unknown');
    expect(document.querySelector('[data-state="down"]')).toBeNull();
  });

  it('also treats an empty monitor list as « état inconnu »', () => {
    render(<StatusBar monitors={[]} vps={null} links={links} />);
    expect(screen.getByText('état inconnu')).toBeTruthy();
    expect(dot('Portfolio')).toBe('unknown');
  });

  it('colours dots by monitor state, in link order, and keeps monitors that have no link', () => {
    const monitors: MonitorStatus[] = [
      { name: 'Backup', up: true },
      { name: 'CyberLab', up: false },
      { name: 'Portfolio', up: true, responseMs: 120, certDays: 40 },
    ];
    render(<StatusBar monitors={monitors} vps={null} links={links} />);
    expect(screen.queryByText('état inconnu')).toBeNull();
    expect(dot('Portfolio')).toBe('up');
    expect(dot('CyberLab')).toBe('down');
    expect(dot('Backup')).toBe('up');
    const names = [...document.querySelectorAll('[data-state]')].map((el) => el.textContent);
    expect(names).toEqual(['Portfolio', 'CyberLab', 'Backup']);
  });

  it('marks a linked monitor that Kuma does not report as unknown', () => {
    render(<StatusBar monitors={[{ name: 'Portfolio', up: true }]} vps={null} links={links} />);
    expect(dot('Portfolio')).toBe('up');
    expect(dot('CyberLab')).toBe('unknown');
  });

  it('shows VPS cpu / ram / disk, uptime in days and a sparkline', () => {
    render(<StatusBar monitors={null} vps={vps} links={links} />);
    const bar = screen.getByLabelText('État du VPS');
    expect(bar.textContent).toContain('cpu12%');
    expect(bar.textContent).toContain('ram41%');
    expect(bar.textContent).toContain('disk31%');
    expect(bar.textContent).toContain('up 9j');
    const cpu = bar.querySelector('svg .spark-cpu')!;
    expect(bar.querySelectorAll('svg polyline')).toHaveLength(2);
    expect(cpu.getAttribute('points')!.split(' ')).toHaveLength(3);
  });

  it('says when VPS metrics are unavailable', () => {
    render(<StatusBar monitors={null} vps={null} links={links} />);
    expect(screen.getByLabelText('État du VPS').textContent).toContain('indisponible');
  });
});

describe('downsample', () => {
  it('keeps short histories as they are', () => {
    expect(downsample(vps.history, 48)).toBe(vps.history);
  });

  it('averages a long history into buckets', () => {
    const long = Array.from({ length: 360 }, (_, i) => ({ ts: i, cpu: i % 2 ? 20 : 10, mem: 50 }));
    const out = downsample(long, 48);
    expect(out).toHaveLength(48);
    for (const p of out) {
      expect(p.cpu).toBeGreaterThan(13);
      expect(p.cpu).toBeLessThan(17);
      expect(p.mem).toBe(50);
    }
    expect(out[47]!.ts).toBe(359);
  });
});
