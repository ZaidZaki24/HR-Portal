import { useState } from 'react';

const STORAGE_KEY = 'tempo_theme';
const THEME_COLOR = { dark: '#05070c', light: '#e9eef4' };

// Light/dark theme. index.html applies the saved choice before first paint;
// this hook reads it back and switches it with a short colour crossfade.
export const useTheme = () => {
  const [theme, setTheme] = useState(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  );

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    const root = document.documentElement;

    root.classList.add('theme-switching');
    if (next === 'light') root.dataset.theme = 'light';
    else delete root.dataset.theme;
    window.setTimeout(() => root.classList.remove('theme-switching'), 300);

    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[next]);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode or blocked storage: the theme still applies for this visit.
    }
    setTheme(next);
  };

  return { theme, isLight: theme === 'light', toggleTheme };
};
