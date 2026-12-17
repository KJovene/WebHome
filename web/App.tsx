import { useCallback, useEffect, useState } from 'react';
import type { DashboardState } from '../shared/types';
import { fetchState, logout } from './api';
import { Header } from './components/Header';
import { LinksBar } from './components/LinksBar';
import { Login } from './components/Login';
import { StatusBar } from './components/StatusBar';

type View =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'unreachable' }
  | { kind: 'dashboard'; state: DashboardState };

function showPath(path: string): void {
  if (window.location.pathname !== path) window.history.replaceState(null, '', path);
}

const NEWS_COLUMNS = [
  { key: 'badminton', title: 'badminton' },
  { key: 'devweb', title: 'dev web' },
  { key: 'cyber', title: 'cyber' },
] as const;

function Dashboard({ state, onLogout }: { state: DashboardState; onLogout: (everywhere: boolean) => Promise<void> }) {
  // Task 11 switches this to "on" while agents are shown; the grid animates between both layouts.
  const agents = 'off';
  return (
    <div className="dash" data-agents={agents}>
      <div className="area area-header">
        <Header onLogout={onLogout}>
          <StatusBar monitors={state.monitors} vps={state.vps} links={state.links} />
        </Header>
      </div>

      {/* Placeholders until Task 11 (agents panel, activity feed). Hidden while data-agents="off". */}
      <section className="area area-agents" aria-label="Agents Claude">
        <div className="panel"><h2 className="panel-title" data-accent="green">agents claude</h2></div>
      </section>
      <section className="area area-activity" aria-label="Fil d'activité">
        <div className="panel"><h2 className="panel-title" data-accent="blue">fil d'activité</h2></div>
      </section>

      {/* Placeholders until Task 12 (news columns). */}
      <section className="area area-news" aria-label="Veille">
        {NEWS_COLUMNS.map((col) => (
          <div className="panel" key={col.key} data-category={col.key}>
            <h2 className="panel-title">{col.title}</h2>
          </div>
        ))}
      </section>

      <div className="area area-links">
        <LinksBar groups={state.links} />
      </div>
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

  const onLogout = useCallback(async (everywhere: boolean) => {
    await logout(everywhere);
    showPath('/login');
    setView({ kind: 'login' });
  }, []);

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
      return <Dashboard state={view.state} onLogout={onLogout} />;
  }
}
