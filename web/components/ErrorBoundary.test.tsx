import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

function Boom(): never {
  throw new Error('kaboom');
}

afterEach(() => vi.restoreAllMocks());

describe('ErrorBoundary', () => {
  it('renders its children when nothing throws', () => {
    render(<ErrorBoundary><p>tout va bien</p></ErrorBoundary>);
    expect(screen.getByText('tout va bien')).toBeTruthy();
  });

  it('shows a French message and a reload button instead of a blank page when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    render(<ErrorBoundary onReload={reload}><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain("L'affichage a planté");
    fireEvent.click(screen.getByRole('button', { name: 'Recharger la page' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
