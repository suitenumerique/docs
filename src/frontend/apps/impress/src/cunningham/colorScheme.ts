/**
 * The color scheme (light / dark) chosen by the user is a second axis on top
 * of the theme chosen by the operator (`FRONTEND_THEME`): it selects the dark
 * variant of that theme when one exists, and keeps the theme otherwise.
 *
 * Kept free of the tokens so that `_document` can import it cheaply.
 */
export type ColorScheme = 'light' | 'dark';
export type ColorSchemePreference = ColorScheme | 'auto';

export const COLOR_SCHEME_PREFERENCES: ColorSchemePreference[] = [
  'auto',
  'light',
  'dark',
];
export const COLOR_SCHEME_STORAGE_KEY = 'docs-color-scheme';
export const DARK_COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)';
export const THEME_CLASS_PREFIX = 'cunningham-theme--';

/**
 * The dark variant of a theme is `<theme>-dark`, except the one of `default`,
 * which is `dark` (see `cunningham.ts`).
 */
export const getDarkThemeName = (theme: string) =>
  theme === 'default' ? 'dark' : `${theme}-dark`;

export const isColorSchemePreference = (
  value: unknown,
): value is ColorSchemePreference =>
  COLOR_SCHEME_PREFERENCES.includes(value as ColorSchemePreference);

export const resolveColorScheme = (
  preference: ColorSchemePreference,
  isSystemDark: boolean,
): ColorScheme => {
  if (preference === 'auto') {
    return isSystemDark ? 'dark' : 'light';
  }

  return preference;
};

export const getStoredColorSchemePreference = (): ColorSchemePreference => {
  try {
    const stored = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    return isColorSchemePreference(stored) ? stored : 'auto';
  } catch {
    return 'auto';
  }
};

export const storeColorSchemePreference = (
  preference: ColorSchemePreference,
) => {
  try {
    if (preference === 'auto') {
      window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, preference);
    }
  } catch {
    // Private mode or storage disabled: the choice lasts for the session.
  }
};

export const getSystemIsDark = () => {
  try {
    return window.matchMedia(DARK_COLOR_SCHEME_QUERY).matches;
  } catch {
    return false;
  }
};

/**
 * Script of `public/` loaded by `_document` to apply the dark theme before
 * the first paint.
 */
export const COLOR_SCHEME_SCRIPT_PATH = '/cunningham-color-scheme.js';
