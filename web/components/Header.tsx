import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatClock, formatDay } from '../lib/time';

const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Current time, re-rendered on each second boundary (each minute under reduced motion). */
function useClock(seconds: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const unit = seconds ? 1000 : 60_000;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, unit - (Date.now() % unit));
    };
    timer = setTimeout(tick, unit - (Date.now() % unit));
    return () => clearTimeout(timer);
  }, [seconds]);
  return now;
}

function Clock() {
  const [seconds] = useState(() => !reducedMotion());
  const now = useClock(seconds);
  return (
    <time className="clock" dateTime={now.toISOString()}>
      <span className="clock-day">{formatDay(now)}</span>
      <span className="clock-time">{formatClock(now, seconds)}</span>
    </time>
  );
}

function AccountMenu({ onLogout }: { onLogout: (everywhere: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function run(everywhere: boolean) {
    setError(null);
    try {
      await onLogout(everywhere);
    } catch {
      setError('Déconnexion impossible : serveur injoignable');
    }
  }

  return (
    <div className="menu" ref={root}>
      <button type="button" className="menu-button" aria-label="Menu du compte"
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">⋮</span>
      </button>
      {open && (
        <div className="menu-pop">
          <ul role="menu" aria-label="Compte">
            <li role="none">
              <button type="button" role="menuitem" onClick={() => run(false)}>Se déconnecter</button>
            </li>
            <li role="none">
              <button type="button" role="menuitem" onClick={() => run(true)}>Déconnecter partout</button>
            </li>
          </ul>
          {error && <p className="menu-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}

interface Props {
  /** Agents summary slot (Task 11); defaults to the quiet "no agent" line. */
  agents?: ReactNode;
  /** Status bar (sites + VPS). */
  children?: ReactNode;
  onLogout: (everywhere: boolean) => Promise<void>;
}

export function Header({ agents, children, onLogout }: Props) {
  return (
    <header className="topbar">
      <div className="topbar-id">
        <span className="brand">
          <span className="brand-cursor" aria-hidden="true">▍</span>
          <span>kevin</span><span className="brand-at">@</span><span className="brand-host">hub</span>
        </span>
        <Clock />
      </div>
      <div className="topbar-agents">
        {agents ?? <span className="agents-none"><span aria-hidden="true">○</span> aucun agent</span>}
      </div>
      <div className="topbar-status">{children}</div>
      <AccountMenu onLogout={onLogout} />
    </header>
  );
}
