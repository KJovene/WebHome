import { useId } from 'react';
import type { DashboardState, LinkGroup, VpsPoint, VpsSnapshot } from '../../shared/types';
import { Sparkline, level, monitorDots, type DotState } from '../components/StatusBar';

const STATE_TEXT: Record<DotState, string> = { up: 'en ligne', down: 'hors ligne', unknown: 'pas de sonde' };

/** « en ligne depuis 9 j », « … 5 h », « … 12 min ». */
function onlineSince(seconds: number): string {
  if (seconds >= 86_400) return `en ligne depuis ${Math.floor(seconds / 86_400)} j`;
  if (seconds >= 3600) return `en ligne depuis ${Math.floor(seconds / 3600)} h`;
  return `en ligne depuis ${Math.floor(seconds / 60)} min`;
}

/** Certificates are renewed 30 days ahead: under 14 days something is stuck, under 7 it is urgent. */
const certLevel = (days: number) => (days < 7 ? 'crit' : days < 14 ? 'warn' : 'ok');

function host(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

function Gauge({ label, pct, history, series }: { label: string; pct: number; history?: VpsPoint[]; series?: 'cpu' | 'mem' }) {
  return (
    <div className="gauge" data-level={level(pct)}>
      <span className="gauge-label">{label}</span>
      <span className="gauge-value">{Math.round(pct)}%</span>
      {history && series ? (
        <div className="gauge-chart" data-series={series}>
          <Sparkline history={history} series={[series]} width={240} height={44} />
          <span className="gauge-axis" aria-hidden="true"><span>1 h</span><span>maintenant</span></span>
        </div>
      ) : (
        // An SVG bar: its width is an attribute, so no inline style under the strict CSP.
        <svg className="gauge-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
          <rect className="gauge-track" width="100" height="4" rx="1" />
          <rect className="gauge-fill" width={Math.min(Math.max(pct, 0), 100)} height="4" rx="1" />
        </svg>
      )}
    </div>
  );
}

function ServerPanel({ vps }: { vps: VpsSnapshot | null }) {
  const titleId = useId();
  return (
    <section className="panel vps-server" data-accent="blue" aria-labelledby={titleId}>
      <h2 className="panel-title" id={titleId}>serveur</h2>
      {vps ? (
        <div className="vps-big">
          <Gauge label="cpu" pct={vps.cpuPct} history={vps.history} series="cpu" />
          <Gauge label="ram" pct={vps.memPct} history={vps.history} series="mem" />
          <Gauge label="disque" pct={vps.diskPct} />
          <div className="gauge">
            <span className="gauge-label">charge</span>
            <span className="gauge-value">{vps.load1.toFixed(2)}</span>
            <span className="gauge-note">moyenne sur 1 min</span>
          </div>
          <p className="vps-since">{onlineSince(vps.uptimeS)}</p>
        </div>
      ) : (
        <p className="page-empty">VPS indisponible</p>
      )}
    </section>
  );
}

function SitesPanel({ state }: { state: DashboardState }) {
  const titleId = useId();
  const unknown = !state.monitors || state.monitors.length === 0;
  const dots = monitorDots(state.monitors, state.links);
  return (
    <section className="panel vps-sites" data-accent="green" aria-labelledby={titleId}>
      <h2 className="panel-title" id={titleId}>sites</h2>
      {unknown ? (
        <p className="page-empty sites-unknown">état inconnu</p>
      ) : (
        <div className="sites-scroll">
          <table className="sites-table" aria-label="État des sites">
            <thead>
              <tr><th scope="col">Site</th><th scope="col">État</th><th scope="col">Réponse</th><th scope="col">Certificat</th></tr>
            </thead>
            <tbody>
              {dots.map(({ name, state: dot, monitor: m }) => (
                <tr key={name} className="site-row" data-state={dot}>
                  <th scope="row"><span className="site-row-name">{name}</span></th>
                  <td className="site-row-state">{STATE_TEXT[dot]}</td>
                  <td>{m?.responseMs !== undefined ? `${Math.round(m.responseMs)} ms` : '—'}</td>
                  <td data-level={m?.certDays !== undefined ? certLevel(m.certDays) : undefined}>
                    {m?.certDays !== undefined ? `${Math.floor(m.certDays)} j` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LinkCard({ group, states }: { group: LinkGroup; states: Map<string, DotState> }) {
  const titleId = useId();
  return (
    <section className="panel link-card" aria-labelledby={titleId}>
      <h2 className="panel-title" id={titleId}>{group.title}</h2>
      <ul className="link-card-list">
        {group.links.map((l) => (
          <li key={l.url}>
            <a className="link-row" href={l.url} target="_blank" rel="noopener noreferrer"
              data-state={l.monitor ? states.get(l.monitor) ?? 'unknown' : undefined}>
              <span className="link-row-label">{l.label}</span>
              <span className="link-row-host">{host(l.url)}</span>
              {l.vpn && <span className="badge-vpn" title="Accessible via le VPN">VPN</span>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The server in large, every site's health, and every access link. */
export function VpsPage({ state }: { state: DashboardState }) {
  const states = new Map(monitorDots(state.monitors, state.links).map((d) => [d.name, d.state]));
  return (
    <div className="vps-page">
      <ServerPanel vps={state.vps} />
      <SitesPanel state={state} />
      <div className="vps-links">
        {state.links.map((g) => <LinkCard key={g.title} group={g} states={states} />)}
      </div>
    </div>
  );
}
