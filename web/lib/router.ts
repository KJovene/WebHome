import { useCallback, useEffect, useState } from 'react';

export type Route = '/' | '/veille' | '/agents' | '/vps';

export const ROUTES: readonly Route[] = ['/', '/veille', '/agents', '/vps'];

/** The page an address shows; anything else (including /login) is the overview. */
export function parseRoute(pathname: string): Route {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (ROUTES as readonly string[]).includes(path) ? (path as Route) : '/';
}

/** Puts `route` in the address bar without a new history entry, when it is not already there. */
function settle(route: Route): void {
  if (window.location.pathname !== route) window.history.replaceState(null, '', route);
}

/**
 * The current page, from the real address (History API). `navigate` pushes an entry, so the
 * browser's back and forward buttons work; an unknown address is replaced by `/`.
 */
export function useRoute(): { path: Route; navigate(to: Route): void } {
  const [path, setPath] = useState<Route>(() => parseRoute(window.location.pathname));

  useEffect(() => {
    settle(parseRoute(window.location.pathname));
    const onPop = () => {
      const route = parseRoute(window.location.pathname);
      settle(route);
      setPath(route);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: Route) => {
    if (window.location.pathname !== to) window.history.pushState(null, '', to);
    setPath(to);
  }, []);

  return { path, navigate };
}
