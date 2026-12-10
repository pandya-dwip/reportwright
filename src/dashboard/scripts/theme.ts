import type { ReportTheme } from '../../core/config/types.js';

const STORAGE_KEY = 'reportwright-theme';
const darkQuery = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)');

function isTheme(value: unknown): value is ReportTheme {
  return value === 'light' || value === 'dark' || value === 'system';
}

/** Saved preference, falling back to the theme configured when the report was generated. */
export function loadThemePreference(configured: ReportTheme): ReportTheme {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isTheme(stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable for file:// pages; use the configured theme.
  }
  return configured;
}

export function applyTheme(preference: ReportTheme): void {
  const dark = preference === 'dark' || (preference === 'system' && darkQuery().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themePreference = preference;
}

export function saveThemePreference(preference: ReportTheme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Not persisted; the choice still applies to this page view.
  }
  applyTheme(preference);
}

export function currentThemePreference(): ReportTheme {
  const value = document.documentElement.dataset.themePreference;
  return isTheme(value) ? value : 'system';
}

/** Follows OS theme changes while the preference is `system`. */
export function watchSystemTheme(): void {
  darkQuery().addEventListener('change', () => {
    if (currentThemePreference() === 'system') {
      applyTheme('system');
    }
  });
}
