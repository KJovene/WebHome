import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DashboardState } from '../shared/types';
import { App, applyMessage } from './App';
import { FakeEventSource } from './testing/FakeEventSource';

const state: DashboardState = {
  now: Date.now(), agents: [], activity: [], monitors: null, vps: null,
  news: { devweb: [], cyber: [] }, une: [], feedErrors: [],
  links: [{ title: 'Outils', links: [{ label: 'GitHub', url: 'https://github.com/KJovene' }] }],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('App', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    FakeEventSource.reset();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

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
    for (const area of ['agents', 'activity', 'news', 'links']) {
      expect(root.querySelector(`.area-${area}`), area).not.toBeNull();
    }
    // The header sits above every page, outside the overview grid.
    expect(container.querySelector('.area-header .topbar')).not.toBeNull();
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

  it('keeps the data on a stream drop, re-fetches the state on reconnect, and goes to login on 401', async () => {
    document.title = 'titre initial';
    let current: DashboardState | 'unauthorized' = state;
    const fetchMock = vi.fn(async () =>
      current === 'unauthorized' ? json({ error: 'unauthorized' }, 401) : json(current));
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('link', { name: 'GitHub' });
    const es = FakeEventSource.last;
    act(() => { es.open(); });
    expect(screen.queryByText('reconnexion…')).toBeNull();
    expect(document.title).toBe('WebHome');

    // Redeploy: the stream drops, the page keeps what it shows.
    act(() => { es.fail(); });
    expect(screen.getByText('reconnexion…')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GitHub' })).toBeTruthy();

    // Back online: the snapshot is fetched again and replaces the state.
    current = { ...state, links: [{ title: 'Outils', links: [{ label: 'Claude', url: 'https://claude.ai' }] }] };
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    fetchMock.mockClear();
    act(() => { es.open(); });
    expect(await screen.findByRole('link', { name: 'Claude' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/state', expect.anything());
    expect(screen.queryByText('reconnexion…')).toBeNull();

    // Session expired: the server closes the stream; the re-check answers 401.
    current = 'unauthorized';
    act(() => { es.fail(); });
    expect(await screen.findByLabelText('Mot de passe')).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
    expect(document.title).toBe('titre initial');
  });

  describe('side panel and pages', () => {
    const working = {
      sessionId: 's1', project: 'WebHome', status: 'working' as const, task: 'écrire le panneau',
      startedAt: Date.now() - 60_000, lastEventAt: Date.now(), toolCount: 3,
    };
    const nav = () => screen.getByRole('navigation', { name: 'Rubriques' });
    const entry = (name: RegExp) => within(nav()).getByRole('link', { name });

    it('opens on the overview with the side panel', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(state)));
      const { container } = render(<App />);
      await screen.findByRole('navigation', { name: 'Rubriques' });
      expect(entry(/^Vue d'ensemble/).getAttribute('aria-current')).toBe('page');
      expect(container.querySelector('.dash')).not.toBeNull();
    });

    it('moves between pages without reloading and keeps the one live stream', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json({ ...state, agents: [working] })));
      render(<App />);
      await screen.findByRole('navigation', { name: 'Rubriques' });
      act(() => { FakeEventSource.last.open(); });

      fireEvent.click(entry(/^Veille/));
      expect(window.location.pathname).toBe('/veille');
      expect(screen.getByRole('region', { name: 'Dev web' })).toBeTruthy();
      expect(entry(/^Veille/).getAttribute('aria-current')).toBe('page');

      fireEvent.click(entry(/^Agents/));
      expect(window.location.pathname).toBe('/agents');
      expect(screen.getByRole('article', { name: 'WebHome : en cours' })).toBeTruthy();

      fireEvent.click(entry(/^VPS/));
      expect(screen.getByRole('region', { name: 'serveur' })).toBeTruthy();

      // Back button.
      act(() => {
        window.history.replaceState(null, '', '/veille');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(screen.getByRole('region', { name: 'Dev web' })).toBeTruthy();

      expect(FakeEventSource.instances).toHaveLength(1);
      expect(FakeEventSource.last.readyState).toBe(FakeEventSource.OPEN);
      // Header and tab title on every page.
      expect(screen.getByText('● 1 en cours')).toBeTruthy();
      expect(document.title).toBe('● 1 agent · WebHome');
    });

    it('applies live messages on a detail page', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(state)));
      window.history.replaceState(null, '', '/agents');
      render(<App />);
      expect(await screen.findByText('aucun agent en cours')).toBeTruthy();
      act(() => {
        FakeEventSource.last.open();
        FakeEventSource.last.send('agents', { type: 'agents', agents: [working] });
      });
      expect(screen.getByRole('article', { name: 'WebHome : en cours' })).toBeTruthy();
      expect(entry(/^Agents/).getAttribute('aria-label')).toBe('Agents, 1 en cours');
    });

    it('opens the page given in the address', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(state)));
      window.history.replaceState(null, '', '/vps');
      render(<App />);
      expect(await screen.findByRole('region', { name: 'serveur' })).toBeTruthy();
      expect(window.location.pathname).toBe('/vps');
    });

    it('sends an unknown address to the overview', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => json(state)));
      window.history.replaceState(null, '', '/nimporte');
      const { container } = render(<App />);
      await screen.findByRole('navigation', { name: 'Rubriques' });
      expect(window.location.pathname).toBe('/');
      expect(container.querySelector('.dash')).not.toBeNull();
    });

    it('comes back to the page the user was on after logging in', async () => {
      let authed = false;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/login') { authed = true; return new Response(null, { status: 204 }); }
        return authed ? json(state) : json({ error: 'unauthorized' }, 401);
      }));
      window.history.replaceState(null, '', '/veille');
      render(<App />);
      fireEvent.change(await screen.findByLabelText('Mot de passe'), { target: { value: 'pw' } });
      expect(window.location.pathname).toBe('/login');
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
      expect(await screen.findByRole('region', { name: 'Dev web' })).toBeTruthy();
      expect(window.location.pathname).toBe('/veille');
    });

    it('comes back to the current page after a session expiry on the stream', async () => {
      let authed = true;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/login') { authed = true; return new Response(null, { status: 204 }); }
        return authed ? json(state) : json({ error: 'unauthorized' }, 401);
      }));
      render(<App />);
      await screen.findByRole('navigation', { name: 'Rubriques' });
      fireEvent.click(entry(/^VPS/));
      authed = false;
      act(() => { FakeEventSource.last.fail(); });
      fireEvent.change(await screen.findByLabelText('Mot de passe'), { target: { value: 'pw' } });
      fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
      expect(await screen.findByRole('region', { name: 'serveur' })).toBeTruthy();
      expect(window.location.pathname).toBe('/vps');
    });
  });
});

describe('applyMessage', () => {
  it('stores the topics, the une and the feed errors of a news message', () => {
    const topic = { id: 't1', category: 'cyber' as const, title: 'Faille', link: 'https://e.test/1', source: 'Zataz', otherSources: [],
      summary: null, image: null, publishedAt: 5, tags: [], score: 8, important: true };
    const next = applyMessage({ ...state, une: [] }, {
      type: 'news', news: { devweb: [], cyber: [topic] }, une: ['t1'], feedErrors: [{ source: 'X', category: 'cyber' }],
    });
    expect(next.news.cyber).toEqual([topic]);
    expect(next.une).toEqual(['t1']);
    expect(next.feedErrors).toEqual([{ source: 'X', category: 'cyber' }]);
    expect(next.links).toBe(state.links);
  });
});
