import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isShown } from '../shared/agents';
import { mergeVps } from '../shared/vps';
import type { AgentEvent, DashboardState, StreamMessage } from '../shared/types';
import { connectStream, fetchState, logout, type StreamStatus } from './api';
import { AgentsSummary } from './components/AgentsPanel';
import { Header } from './components/Header';
import { Login } from './components/Login';
import { SidePanel } from './components/SidePanel';
import { StatusBar } from './components/StatusBar';
import { navBadges } from './lib/navBadges';
import { parseRoute, useRoute, type Route } from './lib/router';
import { tabTitle } from './lib/tabTitle';
import { AgentsPage } from './pages/AgentsPage';
import { Overview } from './pages/Overview';
import { VeillePage } from './pages/VeillePage';
import { VpsPage } from './pages/VpsPage';

type View =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'unreachable' }
  | { kind: 'dashboard'; state: DashboardState };

function showPath(path: string): void {
  if (window.location.pathname !== path) window.history.replaceState(null, '', path);
}

const PAGE_LABEL: Record<Route, string> = {
  '/': "Vue d'ensemble", '/veille': 'Veille', '/agents': 'Agents', '/vps': 'VPS',
};

/** Events kept client-side; the feed shows the last 50 visible lines among them. */
const ACTIVITY_BUFFER = 200;
/** How often "shown" is re-evaluated, so a finished turn's 60 s linger ends without a new event. */
const SHOWN_CHECK_MS = 5000;

const newestFirst = (a: AgentEvent, b: AgentEvent) => b.ts - a.ts || b.id - a.id;

export function applyMessage(s: DashboardState, m: StreamMessage): DashboardState {
  switch (m.type) {
    case 'agents': {
      const e = m.event; // absent on the server's heartbeat
      if (!e || s.activity.some((a) => a.id === e.id)) return { ...s, agents: m.agents };
      return { ...s, agents: m.agents, activity: [e, ...s.activity].sort(newestFirst).slice(0, ACTIVITY_BUFFER) };
    }
    case 'vps': // newest point only: appended to the hour already on screen
      return { ...s, vps: mergeVps(s.vps, m.vps) };
    case 'monitors':
      return { ...s, monitors: m.monitors };
    case 'news':
      return { ...s, news: m.news, une: m.une, feedErrors: m.feedErrors };
  }
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

interface DashboardProps {
  initial: DashboardState;
  onLogout: (everywhere: boolean) => Promise<void>;
  onUnauthorized: () => void;
}

/** The signed-in shell: side panel, header, and the current page, over one state and one live stream. */
function Dashboard({ initial, onLogout, onUnauthorized }: DashboardProps) {
  const [state, setState] = useState(initial);
  const [stream, setStream] = useState<StreamStatus>('live');
  const now = useNow(SHOWN_CHECK_MS);
  const { path, navigate } = useRoute();

  useEffect(() => connectStream({
    onMessage: (m) => setState((s) => applyMessage(s, m)),
    onState: setState,
    onStatus: setStream,
    onUnauthorized,
  }), [onUnauthorized]);

  const shown = useMemo(() => state.agents.filter((s) => isShown(s, now)), [state.agents, now]);
  const badges = useMemo(() => navBadges(state, now), [state, now]);

  // Declared first so it captures the page title before the next effect replaces it.
  useEffect(() => {
    const original = document.title;
    return () => { document.title = original; };
  }, []);
  useEffect(() => { document.title = tabTitle(state.agents, now); }, [state.agents, now]);

  return (
    <div className="shell" data-route={path}>
      <SidePanel route={path} onNavigate={navigate} badges={badges} />
      <div className="main">
        <div className="area-header">
          <Header onLogout={onLogout} agents={shown.length > 0 ? <AgentsSummary sessions={shown} /> : undefined}>
            <StatusBar monitors={state.monitors} vps={state.vps} links={state.links} />
          </Header>
        </div>
        <main className="page" aria-label={PAGE_LABEL[path]}>
          {path === '/' && <Overview state={state} shown={shown} now={now} />}
          {path === '/veille' && <VeillePage state={state} now={now} />}
          {path === '/agents' && <AgentsPage state={state} shown={shown} now={now} />}
          {path === '/vps' && <VpsPage state={state} />}
        </main>
      </div>

      {stream === 'reconnecting' && <p className="stream-banner" role="status">reconnexion…</p>}
    </div>
  );
}

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  /** The page to show once signed in: the one the address named, or the one left for the login. */
  const returnTo = useRef<Route>(parseRoute(window.location.pathname));

  const toLogin = useCallback(() => {
    if (window.location.pathname !== '/login') returnTo.current = parseRoute(window.location.pathname);
    showPath('/login');
    setView({ kind: 'login' });
  }, []);

  const load = useCallback(async () => {
    try {
      const state = await fetchState();
      if (state === 'unauthorized') {
        toLogin();
      } else {
        showPath(returnTo.current);
        setView({ kind: 'dashboard', state });
      }
    } catch {
      setView({ kind: 'unreachable' });
    }
  }, [toLogin]);

  useEffect(() => { void load(); }, [load]);

  const onLogout = useCallback(async (everywhere: boolean) => {
    await logout(everywhere);
    toLogin();
  }, [toLogin]);

  switch (view.kind) {
    case 'loading':
      return <main className="boot" aria-busy="true" />;
    case 'login':
      return <Login onSuccess={() => void load()} />;
    case 'unreachable':
      return (
        <main className="boot">
          <div className="boot-card">
            <p>Serveur injoignable.</p>
            <button type="button" className="btn-primary" onClick={() => { setView({ kind: 'loading' }); void load(); }}>
              Réessayer
            </button>
          </div>
        </main>
      );
    case 'dashboard':
      return <Dashboard initial={view.state} onLogout={onLogout} onUnauthorized={toLogin} />;
  }
}
