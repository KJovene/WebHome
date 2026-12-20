import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { NavBadges } from '../lib/navBadges';
import { SidePanel } from './SidePanel';

const quiet: NavBadges = { agents: { count: 0, tone: 'none' }, vps: 'ok', veille: 0 };

const link = (name: RegExp) => screen.getByRole('link', { name });

describe('SidePanel', () => {
  it('shows the brand and the four entries as real links', () => {
    render(<SidePanel route="/" onNavigate={() => {}} badges={quiet} />);
    const nav = screen.getByRole('navigation', { name: 'Rubriques' });
    expect(within(nav).getByText('hub')).toBeTruthy();
    expect(link(/^Vue d'ensemble/).getAttribute('href')).toBe('/');
    expect(link(/^Veille/).getAttribute('href')).toBe('/veille');
    expect(link(/^Agents/).getAttribute('href')).toBe('/agents');
    expect(link(/^VPS/).getAttribute('href')).toBe('/vps');
  });

  it('marks the current entry, and only it', () => {
    render(<SidePanel route="/agents" onNavigate={() => {}} badges={quiet} />);
    expect(link(/^Agents/).getAttribute('aria-current')).toBe('page');
    for (const other of [/^Vue d'ensemble/, /^Veille/, /^VPS/]) {
      expect(link(other).getAttribute('aria-current')).toBeNull();
    }
  });

  it('navigates without reloading on a plain click', () => {
    const onNavigate = vi.fn();
    render(<SidePanel route="/" onNavigate={onNavigate} badges={quiet} />);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link(/^Veille/).dispatchEvent(click);
    expect(onNavigate).toHaveBeenCalledWith('/veille');
    expect(click.defaultPrevented).toBe(true);
  });

  it.each([
    ['cmd', { metaKey: true }],
    ['ctrl', { ctrlKey: true }],
    ['shift', { shiftKey: true }],
    ['middle button', { button: 1 }],
  ])('leaves a %s click to the browser (new tab or window)', (_, init) => {
    const onNavigate = vi.fn();
    render(<SidePanel route="/" onNavigate={onNavigate} badges={quiet} />);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    // Read the outcome once React is done, then cancel: jsdom cannot open a tab and would log it.
    let preventedByApp: boolean | undefined;
    const record = (e: Event) => { preventedByApp = e.defaultPrevented; e.preventDefault(); };
    window.addEventListener('click', record);
    try {
      link(/^VPS/).dispatchEvent(click);
    } finally {
      window.removeEventListener('click', record);
    }
    expect(onNavigate).not.toHaveBeenCalled();
    expect(preventedByApp).toBe(false);
  });

  it('shows no badge when there is nothing to report', () => {
    const { container } = render(<SidePanel route="/" onNavigate={() => {}} badges={quiet} />);
    expect(container.querySelector('.nav-badge')).toBeNull();
  });

  it('shows the running agents in green, and in orange when one waits', () => {
    const { rerender } = render(<SidePanel route="/" onNavigate={() => {}}
      badges={{ ...quiet, agents: { count: 2, tone: 'working' } }} />);
    let badge = link(/^Agents/).querySelector('.nav-badge')!;
    expect(badge.textContent).toBe('2');
    expect(badge.getAttribute('data-tone')).toBe('working');
    expect(link(/^Agents/).getAttribute('aria-label')).toBe('Agents, 2 en cours');

    rerender(<SidePanel route="/" onNavigate={() => {}} badges={{ ...quiet, agents: { count: 2, tone: 'waiting' } }} />);
    badge = link(/^Agents/).querySelector('.nav-badge')!;
    expect(badge.getAttribute('data-tone')).toBe('waiting');
    expect(link(/^Agents/).getAttribute('aria-label')).toBe('Agents, 2 en cours, au moins un attend ta réponse');
  });

  it('flags the VPS in red when a site is down, in grey when the state is unknown', () => {
    const { rerender } = render(<SidePanel route="/" onNavigate={() => {}} badges={{ ...quiet, vps: 'down' }} />);
    expect(link(/^VPS/).querySelector('.nav-badge')!.getAttribute('data-tone')).toBe('down');
    expect(link(/^VPS/).getAttribute('aria-label')).toBe('VPS, site hors ligne');

    rerender(<SidePanel route="/" onNavigate={() => {}} badges={{ ...quiet, vps: 'unknown' }} />);
    expect(link(/^VPS/).querySelector('.nav-badge')!.getAttribute('data-tone')).toBe('unknown');
    expect(link(/^VPS/).getAttribute('aria-label')).toBe('VPS, état inconnu');
  });

  it('counts the important topics of the day in the veille', () => {
    render(<SidePanel route="/" onNavigate={() => {}} badges={{ ...quiet, veille: 7 }} />);
    expect(link(/^Veille/).querySelector('.nav-badge')!.textContent).toBe('7');
    expect(link(/^Veille/).getAttribute('aria-label')).toBe('Veille, 7 sujets importants du jour');
  });

  it('keeps every label as a tooltip for the icons-only panel', () => {
    render(<SidePanel route="/" onNavigate={() => {}} badges={quiet} />);
    expect(link(/^Vue d'ensemble/).getAttribute('title')).toBe("Vue d'ensemble");
  });
});
