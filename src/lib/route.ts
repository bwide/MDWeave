import { useMemo, useSyncExternalStore } from 'react';

export interface RepoRoute {
  name: 'repo';
  owner: string;
  repo: string;
  ref: string | null;
  path: string | null;
}

export interface HomeRoute {
  name: 'home';
}

export type AppRoute = HomeRoute | RepoRoute;

const ROUTE_EVENT = 'mdweave:route';

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseRoute(hash: string): AppRoute {
  const raw = hash.replace(/^#\/?/, '');
  if (!raw) return { name: 'home' };
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map(safeDecode);
  if (segments[0] !== 'r' || !segments[1] || !segments[2]) return { name: 'home' };
  const params = new URLSearchParams(queryPart);
  return {
    name: 'repo',
    owner: segments[1],
    repo: segments[2],
    ref: params.get('ref') || null,
    path: params.get('path') || null,
  };
}

export function repoHash(params: {
  owner: string;
  repo: string;
  ref?: string | null;
  path?: string | null;
}): string {
  const query = new URLSearchParams();
  if (params.ref) query.set('ref', params.ref);
  if (params.path) query.set('path', params.path);
  const suffix = query.toString();
  return `#/r/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}${suffix ? `?${suffix}` : ''}`;
}

export function navigate(hash: string, options: { replace?: boolean } = {}): void {
  if (window.location.hash === hash) return;
  if (options.replace) {
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new Event(ROUTE_EVENT));
  } else {
    window.location.hash = hash;
  }
}

export function internalDocumentUrl(params: {
  owner: string;
  repo: string;
  ref: string;
  path: string;
}): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}${repoHash(params)}`;
}

export function subscribeToRoute(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  window.addEventListener(ROUTE_EVENT, onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener(ROUTE_EVENT, onChange);
  };
}

export function getRouteSnapshot(): string {
  return window.location.hash;
}

export function useHashRoute(): AppRoute {
  const hash = useSyncExternalStore(subscribeToRoute, getRouteSnapshot, () => '');
  return useMemo(() => parseRoute(hash), [hash]);
}
