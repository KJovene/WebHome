import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isShown } from '../shared/agents';
import type { AgentEvent, AgentSession, DashboardState, NewsCategory, StreamMessage } from '../shared/types';
import { connectStream, fetchState, logout, type StreamStatus } from './api';
import { ActivityFeed } from './components/ActivityFeed';
import { AgentsPanel, AgentsSummary } from './components/AgentsPanel';
import { Header } from './components/Header';
import { LinksBar } from './components/LinksBar';
import { Login } from './components/Login';
import { NewsColumn } from './components/NewsColumn';
import { StatusBar } from './components/StatusBar';
import { tabTitle } from './lib/tabTitle';

type View =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'unreachable' }
  | { kind: 'dashboard'; state: DashboardState };

function showPath(path: string): void {
  if (window.location.pathname !== path) window.history.replaceState(null, '', path);
}

const NEWS_COLUMNS: NewsCategory[] = ['badminton', 'devweb', 'cyber'];
/** Titles per column: fewer while the agents take the top half of the screen. */
const NEWS_LIMIT = { agents: 8, alone: 14 };

/** Events kept client-side; the feed shows the last 50 visible lines among them. */
const ACTIVITY_BUFFER = 200;
/** How often "shown" is re-evaluated, so a finished turn's 60 s linger ends without a new event. */
const SHOWN_CHECK_MS = 5000;

const newestFirst = (a: AgentEvent, b: AgentEvent) => b.ts - a.ts || b.id - a.id;

function applyMessage(s: DashboardState, m: StreamMessage): DashboardState {
  switch (m.type) {
    case 'agents': {
      const e = m.event; // absent on the server's heartbeat
      if (!e || s.activity.some((a) => a.id === e.id)) return { ...s, agents: m.agents };
      return { ...s, agents: m.agents, activity: [e, ...s.activity].sort(newestFirst).slice(0, ACTIVITY_BUFFER) };
    }
    case 'vps':
      return { ...s, vps: m.vps };
    case 'monitors':
      return { ...s, monitors: m.monitors };
    case 'news':
      return { ...s, news: m.news, feedErrors: m.feedErrors };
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

function Dashboard({ initial, onLogout, onUnauthorized }: DashboardProps) {
  const [state, setState] = useState(initial);
  const [stream, setStream] = useState<StreamStatus>('live');
  const now = useNow(SHOWN_CHECK_MS);

  useEffect(() => connectStream({
    onMessage: (m) => setState((s) => applyMessage(s, m)),
    onState: setState,
    onStatus: setStream,
    onUnauthorized,
  }), [onUnauthorized]);

  const shown = useMemo(() => state.agents.filter((s) => isShown(s, now)), [state.agents, now]);
  const agentsOn = shown.length > 0;
  // While the areas fade out (~300 ms), keep the last cards on screen rather than an empty panel.
  const lastShown = useRef<AgentSession[]>(shown);
  if (agentsOn) lastShown.current = shown;
  const displayed = agentsOn ? shown : lastShown.current;
  const displayedIds = useMemo(() => new Set(displayed.map((s) => s.sessionId)), [displayed]);

  // Declared first so it captures the page title before the next effect replaces it.
  useEffect(() => {
    const original = document.title;
    return () => { document.title = original; };
  }, []);
  useEffect(() => { document.title = tabTitle(state.agents, now); }, [state.agents, now]);

  return (
    <div className="dash" data-agents={agentsOn ? 'on' : 'off'}>
      <div className="area area-header">
        <Header onLogout={onLogout} agents={agentsOn ? <AgentsSummary sessions={shown} /> : undefined}>
          <StatusBar monitors={state.monitors} vps={state.vps} links={state.links} />
        </Header>
      </div>

      <section className="area area-agents" aria-label="Agents Claude" aria-hidden={agentsOn ? undefined : true} inert={!agentsOn}>
        <AgentsPanel sessions={displayed} now={now} />
      </section>
      <section className="area area-activity" aria-label="Fil d'activité" aria-hidden={agentsOn ? undefined : true} inert={!agentsOn}>
        <ActivityFeed events={state.activity} sessionIds={displayedIds} />
      </section>

      <section className="area area-news" aria-label="Veille">
        {NEWS_COLUMNS.map((category) => (
          <NewsColumn
            key={category}
            category={category}
            items={state.news[category] ?? []}
            errors={state.feedErrors.filter((e) => e.category === category).map((e) => e.source)}
            limit={agentsOn ? NEWS_LIMIT.agents : NEWS_LIMIT.alone}
            now={now}
          />
        ))}
      </section>

      <div className="area area-links">
        <LinksBar groups={state.links} />
      </div>

      {stream === 'reconnecting' && <p className="stream-banner" role="status">reconnexion…</p>}
    </div>
  );
}

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });

  const load = useCallback(async () => {
    try {
      const state = await fetchState();
      if (state === 'unauthorized') {
        showPath('/login');
        setView({ kind: 'login' });
      } else {
        showPath('/');
        setView({ kind: 'dashboard', state });
      }
    } catch {
      setView({ kind: 'unreachable' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toLogin = useCallback(() => {
    showPath('/login');
    setView({ kind: 'login' });
  }, []);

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
