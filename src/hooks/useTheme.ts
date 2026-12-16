import { useCallback, useEffect, useState } from 'react';
import { readString, writeString } from '../lib/storage';

export type Theme = 'light' | 'dark';

const THEME_KEY = 'mdweave.theme';

function initialTheme(): Theme {
  const stored = readString(THEME_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#1b1916' : '#f6f2ea');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === 'dark' ? 'light' : 'dark';
      writeString(THEME_KEY, next);
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}
