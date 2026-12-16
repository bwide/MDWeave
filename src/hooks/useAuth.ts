import { useCallback, useEffect, useRef, useState } from 'react';
import { GitHubError, validateToken } from '../lib/github';
import type { GitHubUser } from '../lib/types';
import { clearToken, isTokenRemembered, loadToken, saveToken } from '../lib/tokenStorage';

export type AuthStatus = 'signed-out' | 'checking' | 'ready' | 'error';

export interface AuthController {
  token: string | null;
  user: GitHubUser | null;
  status: AuthStatus;
  error: string | null;
  connecting: boolean;
  remembered: boolean;
  connect: (token: string, remember: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  disconnect: () => void;
  dismissError: () => void;
}

export function useAuth(): AuthController {
  const [token, setToken] = useState<string | null>(() => loadToken());
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (loadToken() ? 'checking' : 'signed-out'));
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [remembered, setRemembered] = useState<boolean>(() => isTokenRemembered());
  const requestId = useRef(0);

  useEffect(() => {
    const stored = loadToken();
    if (!stored) {
      setStatus('signed-out');
      return;
    }
    const id = ++requestId.current;
    setToken(stored);
    setStatus('checking');
    validateToken(stored)
      .then((nextUser) => {
        if (requestId.current !== id) return;
        setUser(nextUser);
        setStatus('ready');
        setError(null);
      })
      .catch((caught: unknown) => {
        if (requestId.current !== id) return;
        if (caught instanceof GitHubError && caught.kind === 'auth') {
          clearToken();
          setToken(null);
          setRemembered(false);
          setUser(null);
          setStatus('signed-out');
          setError('Your saved token was rejected by GitHub. Connect a new token to continue.');
          return;
        }
        const message = caught instanceof Error ? caught.message : 'Could not verify your GitHub token.';
        setError(message);
        setStatus('error');
      });
  }, []);

  const connect = useCallback(
    async (rawToken: string, remember: boolean): Promise<{ ok: true } | { ok: false; error: string }> => {
      const clean = rawToken.trim();
      if (!clean) return { ok: false, error: 'Paste a GitHub token first.' };
      setConnecting(true);
      setError(null);
      try {
        const nextUser = await validateToken(clean);
        saveToken(clean, remember);
        requestId.current += 1;
        setToken(clean);
        setUser(nextUser);
        setRemembered(remember);
        setStatus('ready');
        return { ok: true };
      } catch (caught: unknown) {
        const message = caught instanceof Error ? caught.message : 'Could not verify that token.';
        setError(message);
        return { ok: false, error: message };
      } finally {
        setConnecting(false);
      }
    },
    [],
  );

  const disconnect = useCallback(() => {
    clearToken();
    requestId.current += 1;
    setToken(null);
    setUser(null);
    setRemembered(false);
    setStatus('signed-out');
    setError(null);
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  return { token, user, status, error, connecting, remembered, connect, disconnect, dismissError };
}
