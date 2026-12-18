import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { parseRoute, useRoute } from './router';

const go = (path: string) => window.history.replaceState(null, '', path);

describe('parseRoute', () => {
  it.each(['/', '/veille', '/agents', '/vps'])('keeps %s', (path) => {
    expect(parseRoute(path)).toBe(path);
  });

  it.each(['/login', '/nope', '/veille/2', '', '/VPS'])('sends %s to /', (path) => {
    expect(parseRoute(path)).toBe('/');
  });

  it('ignores a trailing slash', () => {
    expect(parseRoute('/agents/')).toBe('/agents');
  });
});

describe('useRoute', () => {
  beforeEach(() => go('/'));
  afterEach(() => go('/'));

  it('starts on the current address', () => {
    go('/veille');
    const { result } = renderHook(() => useRoute());
    expect(result.current.path).toBe('/veille');
  });

  it('replaces an unknown address with / without adding a history entry', () => {
    go('/inconnu');
    const before = window.history.length;
    const { result } = renderHook(() => useRoute());
    expect(result.current.path).toBe('/');
    expect(window.location.pathname).toBe('/');
    expect(window.history.length).toBe(before);
  });

  it('navigate pushes a history entry and updates the path', () => {
    const { result } = renderHook(() => useRoute());
    const before = window.history.length;
    act(() => { result.current.navigate('/vps'); });
    expect(result.current.path).toBe('/vps');
    expect(window.location.pathname).toBe('/vps');
    expect(window.history.length).toBe(before + 1);
  });

  it('navigating to the current page adds no entry', () => {
    go('/agents');
    const { result } = renderHook(() => useRoute());
    const before = window.history.length;
    act(() => { result.current.navigate('/agents'); });
    expect(window.history.length).toBe(before);
  });

  it('follows the back and forward buttons (popstate)', () => {
    const { result } = renderHook(() => useRoute());
    act(() => { result.current.navigate('/agents'); });
    act(() => {
      go('/veille');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.path).toBe('/veille');
  });

  it('sends an unknown address reached by popstate to /', () => {
    const { result } = renderHook(() => useRoute());
    act(() => {
      go('/ailleurs');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.path).toBe('/');
    expect(window.location.pathname).toBe('/');
  });

  it('stops listening once unmounted', () => {
    const { result, unmount } = renderHook(() => useRoute());
    unmount();
    go('/vps');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(result.current.path).toBe('/');
  });
});
