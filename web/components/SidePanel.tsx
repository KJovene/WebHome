import type { MouseEvent, ReactNode } from 'react';
import type { NavBadges } from '../lib/navBadges';
import type { Route } from '../lib/router';

/* Icons: inline SVG, drawn with the text colour (no icon font, no external file). */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="nav-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
    {children}
  </svg>
);

const OverviewIcon = () => (
  <Icon>
    <rect x="3.5" y="3.5" width="7" height="9" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="5" rx="1.5" />
    <rect x="13.5" y="11.5" width="7" height="9" rx="1.5" />
    <rect x="3.5" y="15.5" width="7" height="5" rx="1.5" />
  </Icon>
);

const VeilleIcon = () => (
  <Icon>
    <path d="M4.5 11a8.5 8.5 0 0 1 8.5 8.5" />
    <path d="M4.5 4.5a15 15 0 0 1 15 15" />
    <circle cx="5.5" cy="18.5" r="1.5" />
  </Icon>
);

const AgentsIcon = () => (
  <Icon>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <path d="M7.5 9.5 10.5 12l-3 2.5" />
    <path d="M12.5 15h4" />
  </Icon>
);

const VpsIcon = () => (
  <Icon>
    <rect x="3.5" y="4" width="17" height="7" rx="1.5" />
    <rect x="3.5" y="13" width="17" height="7" rx="1.5" />
    <path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" />
  </Icon>
);

interface Badge { text?: string; tone: string; description: string }

function badgeFor(route: Route, b: NavBadges): Badge | null {
  switch (route) {
    case '/':
      return null;
    case '/veille':
      return b.veille > 0
        ? { text: String(b.veille), tone: 'new', description: `${b.veille} ${b.veille > 1 ? 'sujets importants' : 'sujet important'} du jour` }
        : null;
    case '/agents': {
      const { count, tone } = b.agents;
      if (tone === 'none') return null;
      const running = `${count} en cours`;
      return { text: String(count), tone, description: tone === 'waiting' ? `${running}, au moins un attend ta réponse` : running };
    }
    case '/vps':
      if (b.vps === 'down') return { tone: 'down', description: 'site hors ligne' };
      if (b.vps === 'unknown') return { tone: 'unknown', description: 'état inconnu' };
      return null;
  }
}

const ENTRIES: { route: Route; label: string; icon: () => ReactNode }[] = [
  { route: '/', label: "Vue d'ensemble", icon: OverviewIcon },
  { route: '/veille', label: 'Veille', icon: VeilleIcon },
  { route: '/agents', label: 'Agents', icon: AgentsIcon },
  { route: '/vps', label: 'VPS', icon: VpsIcon },
];

interface Props {
  route: Route;
  onNavigate: (to: Route) => void;
  badges: NavBadges;
}

/**
 * Left panel (icons only below 900 px, bottom tab bar on phones). Entries are real links: a plain
 * click navigates in place, a cmd/ctrl/shift or middle click is left to the browser (new tab).
 */
export function SidePanel({ route, onNavigate, badges }: Props) {
  const follow = (to: Route) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(to);
  };

  return (
    <nav className="side" aria-label="Rubriques">
      <p className="side-brand brand" aria-hidden="true">
        <span className="brand-cursor">▍</span>
        <span className="side-brand-name">kevin<span className="brand-at">@</span><span className="brand-host">hub</span></span>
      </p>
      <ul className="side-list">
        {ENTRIES.map(({ route: to, label, icon: EntryIcon }) => {
          const badge = badgeFor(to, badges);
          return (
            <li key={to}>
              <a
                className="side-link"
                href={to}
                onClick={follow(to)}
                aria-current={route === to ? 'page' : undefined}
                aria-label={badge ? `${label}, ${badge.description}` : label}
                title={label}
              >
                <EntryIcon />
                <span className="side-label">{label}</span>
                {badge && <span className="nav-badge" data-tone={badge.tone} aria-hidden="true">{badge.text}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
