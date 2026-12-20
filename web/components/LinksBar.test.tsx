import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { LinkGroup } from '../../shared/types';
import { LinksBar } from './LinksBar';

const groups: LinkGroup[] = [
  { title: 'Mes sites', links: [{ label: 'Portfolio', url: 'https://kevinjovene.fr' }] },
  { title: 'Admin (VPN)', links: [{ label: 'Coolify', url: 'https://coolify.kevinjovene.fr', vpn: true }] },
];

describe('LinksBar', () => {
  it('renders each group title and its links', () => {
    render(<LinksBar groups={groups} />);
    expect(screen.getByText('Mes sites')).toBeTruthy();
    expect(screen.getByText('Admin (VPN)')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Portfolio/ }).getAttribute('href')).toBe('https://kevinjovene.fr');
  });

  it('shows a VPN badge only on vpn links', () => {
    render(<LinksBar groups={groups} />);
    expect(screen.getByRole('link', { name: /Coolify/ }).textContent).toBe('CoolifyVPN');
    expect(screen.getByRole('link', { name: /Portfolio/ }).textContent).toBe('Portfolio');
  });

  it('opens links in a new tab without opener or referrer', () => {
    render(<LinksBar groups={groups} />);
    for (const a of screen.getAllByRole('link')) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });
});
