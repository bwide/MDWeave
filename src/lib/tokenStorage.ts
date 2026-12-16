const SESSION_KEY = 'mdweave.token';
const REMEMBERED_KEY = 'mdweave.token.remembered';

function read(store: Storage, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function write(store: Storage, key: string, value: string | null): void {
  try {
    if (value === null) {
      store.removeItem(key);
    } else {
      store.setItem(key, value);
    }
  } catch {
    // Storage can be unavailable in private browsing or with blocked cookies.
  }
}

export function loadToken(): string | null {
  return read(sessionStorage, SESSION_KEY) || read(localStorage, REMEMBERED_KEY);
}

export function isTokenRemembered(): boolean {
  return Boolean(read(localStorage, REMEMBERED_KEY));
}

export function saveToken(token: string, remember: boolean): void {
  const clean = token.trim();
  write(sessionStorage, SESSION_KEY, clean);
  write(localStorage, REMEMBERED_KEY, remember ? clean : null);
}

export function clearToken(): void {
  write(sessionStorage, SESSION_KEY, null);
  write(localStorage, REMEMBERED_KEY, null);
}
