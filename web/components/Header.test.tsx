import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Header } from './Header';

afterEach(() => { vi.useRealTimers(); });

describe('Header', () => {
  it('shows the prompt, the French date and a clock that ticks every second', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 11, 16, 14, 32, 7));
    render(<Header onLogout={vi.fn()} />);
    expect(screen.getByText('kevin')).toBeTruthy();
    expect(screen.getByText('mer. 16 déc.')).toBeTruthy();
    expect(screen.getByText('14:32:07')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText('14:32:08')).toBeTruthy();
  });

  it('renders the agents summary slot and the status children', () => {
    render(<Header onLogout={vi.fn()} agents={<span>2 en cours</span>}><span>statut</span></Header>);
    expect(screen.getByText('2 en cours')).toBeTruthy();
    expect(screen.getByText('statut')).toBeTruthy();
  });

  it.each([
    ['Se déconnecter', false],
    ['Déconnecter partout', true],
  ])('menu item « %s » logs out (everywhere=%s)', async (label, everywhere) => {
    const onLogout = vi.fn(async () => {});
    render(<Header onLogout={onLogout} />);
    expect(screen.queryByRole('menuitem', { name: label })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu du compte' }));
    fireEvent.click(screen.getByRole('menuitem', { name: label }));
    await waitFor(() => expect(onLogout).toHaveBeenCalledWith(everywhere));
  });

  it('shows an error in the menu when logging out fails', async () => {
    const onLogout = vi.fn(async () => { throw new Error('offline'); });
    render(<Header onLogout={onLogout} />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu du compte' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Se déconnecter' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Déconnexion impossible/);
  });
});
