import type { LinkGroup } from '../../shared/types';

export function LinksBar({ groups }: { groups: LinkGroup[] }) {
  return (
    <nav className="links" aria-label="Liens">
      {groups.map((g) => (
        <div className="link-group" key={g.title}>
          <span className="link-group-title">{g.title}</span>
          <ul className="link-list">
            {g.links.map((l) => (
              <li key={l.url}>
                <a className="link" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                  {l.label}
                  {l.vpn && <span className="badge-vpn" title="Accessible via le VPN">VPN</span>}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
