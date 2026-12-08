import { useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';
export type AccentTheme = 'teal' | 'indigo' | 'zinc' | 'amber';

export interface AccentOption {
  id: AccentTheme;
  label: string;
  swatch: string;
}

export const ACCENT_OPTIONS: AccentOption[] = [
  { id: 'teal', label: 'Zamrud', swatch: '#0F766E' },
  { id: 'indigo', label: 'Indigo', swatch: '#4338CA' },
  { id: 'zinc', label: 'Karbon', swatch: '#18181B' },
  { id: 'amber', label: 'Sienna', swatch: '#B45309' },
];

const MODE_KEY = 'kasirnusa_theme_mode';
const ACCENT_KEY = 'kasirnusa_theme_accent';

function readInitialMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage access restrictions
  }
  return 'light';
}

function readInitialAccent(): AccentTheme {
  try {
    const saved = window.localStorage.getItem(ACCENT_KEY);
    if (saved === 'teal' || saved === 'indigo' || saved === 'zinc' || saved === 'amber') {
      return saved;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'teal';
}

function applyThemeToDom(mode: ThemeMode, accent: AccentTheme) {
  const root = document.documentElement;
  root.classList.toggle('dark', mode === 'dark');
  root.setAttribute('data-accent', accent);
}

// Synchronize initial theme immediately on module load
if (typeof window !== 'undefined') {
  applyThemeToDom(readInitialMode(), readInitialAccent());
}

export function useAppTheme() {
  const [mode, setMode] = useState<ThemeMode>(readInitialMode);
  const [accent, setAccent] = useState<AccentTheme>(readInitialAccent);

  useEffect(() => {
    applyThemeToDom(mode, accent);
    try {
      window.localStorage.setItem(MODE_KEY, mode);
      window.localStorage.setItem(ACCENT_KEY, accent);
    } catch {
      // Ignore storage access restrictions
    }
  }, [mode, accent]);

  const toggleMode = () => setMode((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return {
    mode,
    setMode,
    toggleMode,
    accent,
    setAccent,
  };
}
