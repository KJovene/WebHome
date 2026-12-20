import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { LinkGroup, MonitorStatus, VpsSnapshot } from '../../shared/types';
import { baseState } from '../testing/state';
import { VpsPage } from './VpsPage';

const links: LinkGroup[] = [
  { title: 'Mes sites', links: [
    { label: 'Portfolio', url: 'https://kevinjovene.fr', monitor: 'Portfolio' },
    { label: 'CyberLab', url: 'https://cyberlab.kevinjovene.fr', monitor: 'CyberLab' },
  ] },
  { title: 'Admin (VPN)', links: [{ label: 'Coolify', url: 'https://coolify.kevinjovene.fr', vpn: true, monitor: 'Coolify' }] },
  { title: 'Outils', links: [{ label: 'GitHub', url: 'https://github.com/KJovene' }] },
];

const vps: VpsSnapshot = {
  cpuPct: 12.4, memPct: 41.2, diskPct: 31.6, load1: 0.42, uptimeS: 9 * 86_400 + 3600,
  history: Array.from({ length: 360 }, (_, i) => ({ ts: i * 10_000, cpu: 10 + (i % 7), mem: 40 + (i % 3) })),
};

const monitors: MonitorStatus[] = [
  { name: 'Portfolio', up: true, responseMs: 120.4, certDays: 54.7 },
  { name: 'CyberLab', up: false },
  { name: 'Backup', up: true, responseMs: 8 },
];

const table = () => screen.getByRole('table', { name: 'État des sites' });
const row = (name: string) => within(table()).getByRole('row', { name: new RegExp(`^${name}`) });

describe('VpsPage', () => {
  it('shows the server state in large: cpu, ram, disk, load and uptime', () => {
    render(<VpsPage state={baseState({ vps, monitors, links })} />);
    const server = screen.getByRole('region', { name: 'serveur' });
    expect(within(server).getByText('12%')).toBeTruthy();
    expect(within(server).getByText('41%')).toBeTruthy();
    expect(within(server).getByText('32%')).toBeTruthy();
    expect(within(server).getByText('0.42')).toBeTruthy();
    expect(within(server).getByText('en ligne depuis 9 j')).toBeTruthy();
  });

  it('draws a one-hour curve for the cpu and for the ram', () => {
    const { container } = render(<VpsPage state={baseState({ vps, monitors, links })} />);
    expect(container.querySelectorAll('.vps-big .spark')).toHaveLength(2);
  });

  it('says the server is unavailable when no sample is known', () => {
    render(<VpsPage state={baseState({ vps: null, monitors, links })} />);
    expect(within(screen.getByRole('region', { name: 'serveur' })).getByText('VPS indisponible')).toBeTruthy();
  });

  it('lists each site with its state, response time and certificate days', () => {
    render(<VpsPage state={baseState({ vps, monitors, links })} />);
    const headers = within(table()).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Site', 'État', 'Réponse', 'Certificat']);
    expect(within(row('Portfolio')).getByText('en ligne')).toBeTruthy();
    expect(within(row('Portfolio')).getByText('120 ms')).toBeTruthy();
    expect(within(row('Portfolio')).getByText('54 j')).toBeTruthy();
    expect(within(row('CyberLab')).getByText('hors ligne')).toBeTruthy();
    expect(row('CyberLab').getAttribute('data-state')).toBe('down');
    // Linked but unknown to Kuma, then monitors without a link.
    expect(within(row('Coolify')).getByText('pas de sonde')).toBeTruthy();
    expect(within(row('Backup')).getByText('8 ms')).toBeTruthy();
  });

  it.each([['null', null], ['[]', []]] as const)('shows « état inconnu » instead of the table when monitors is %s', (_, value) => {
    render(<VpsPage state={baseState({ vps, monitors: value as MonitorStatus[] | null, links })} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'sites' })).getByText('état inconnu')).toBeTruthy();
    expect(document.querySelector('[data-state="down"]')).toBeNull();
  });

  it('shows every link group as a card, VPN badge kept', () => {
    render(<VpsPage state={baseState({ vps, monitors, links })} />);
    for (const title of ['Mes sites', 'Admin (VPN)', 'Outils']) {
      expect(screen.getByRole('region', { name: title })).toBeTruthy();
    }
    const coolify = screen.getByRole('link', { name: /Coolify/ });
    expect(coolify.getAttribute('href')).toBe('https://coolify.kevinjovene.fr');
    expect(coolify.getAttribute('target')).toBe('_blank');
    expect(within(coolify).getByText('VPN')).toBeTruthy();
    expect(screen.getByRole('link', { name: /GitHub/ }).getAttribute('rel')).toBe('noopener noreferrer');
  });
});
