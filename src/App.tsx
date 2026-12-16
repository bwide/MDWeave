import { lazy, Suspense, useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Landing from './components/Landing';
import TokenModal from './components/TokenModal';

const Workspace = lazy(() => import('./components/Workspace'));
import { useAuth } from './hooks/useAuth';
import { useTheme } from './hooks/useTheme';
import { navigate, repoHash, useHashRoute } from './lib/route';
import type { ParsedRepoInput } from './lib/repo';

export default function App() {
  const route = useHashRoute();
  const auth = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [tokenOpen, setTokenOpen] = useState(false);

  const openToken = useCallback(() => setTokenOpen(true), []);
  const closeToken = useCallback(() => setTokenOpen(false), []);

  const goHome = useCallback(() => {
    navigate('#/');
  }, []);

  const openRepo = useCallback((parsed: ParsedRepoInput) => {
    navigate(
      repoHash({
        owner: parsed.owner,
        repo: parsed.repo,
        ref: parsed.ref ?? null,
        path: parsed.path ?? null,
      }),
    );
  }, []);

  return (
    <>
      <Suspense
        fallback={
          <div className="app-loading">
            <Loader2 className="spin" size={24} />
            <span>Opening workspace…</span>
          </div>
        }
      >
        {route.name === 'repo' ? (
          <Workspace
            route={route}
            auth={auth}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenToken={openToken}
            onGoHome={goHome}
          />
        ) : (
          <Landing
            auth={auth}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenToken={openToken}
            onOpenRepo={openRepo}
            onGoHome={goHome}
          />
        )}
      </Suspense>
      <TokenModal open={tokenOpen} auth={auth} onClose={closeToken} />
    </>
  );
}
