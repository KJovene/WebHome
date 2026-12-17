import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DashboardState } from '../shared/types';
import { App } from './App';

const state: DashboardState = {
  now: Date.now(), agents: [], activity: [], monitors: null, vps: null,
  news: { badminton: [], devweb: [], cyber: [] }, feedErrors: [],
  links: [{ title: 'Outils', links: [{ label: 'GitHub', url: 'https://github.com/KJovene' }] }],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('App', () => {
  it('shows the login page on 401 and moves the URL to /login', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'unauthorized' }, 401)));
    render(<App />);
    expect(await screen.findByLabelText('Mot de passe')).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
  });

  it('loads the dashboard after a successful login', async () => {
    let authed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/login') { authed = true; return new Response(null, { status: 204 }); }
      return authed ? json(state) : json({ error: 'unauthorized' }, 401);
    }));
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Mot de passe'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('link', { name: 'GitHub' })).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });

  it('renders the dashboard grid with agents off by default and every area', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(state)));
    const { container } = render(<App />);
    await screen.findByRole('link', { name: 'GitHub' });
    const root = container.querySelector('[data-agents]')!;
    expect(root.getAttribute('data-agents')).toBe('off');
    for (const area of ['header', 'agents', 'activity', 'news', 'links']) {
      expect(root.querySelector(`.area-${area}`), area).not.toBeNull();
    }
    expect(screen.getByText('état inconnu')).toBeTruthy();
  });

  it('goes back to the login page after logging out', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url === '/api/logout' ? new Response(null, { status: 204 }) : json(state)));
    render(<App />);
    await screen.findByRole('link', { name: 'GitHub' });
    fireEvent.click(screen.getByRole('button', { name: 'Menu du compte' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Se déconnecter' }));
    expect(await screen.findByLabelText('Mot de passe')).toBeTruthy();
  });

  it('offers a retry when the server is unreachable', async () => {
    const fetchMock = vi.fn(async () => json({}, 502));
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));
  });
});
