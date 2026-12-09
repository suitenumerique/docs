import merge from 'lodash/merge';
import { create } from 'zustand';

import {
  ColorScheme,
  ColorSchemePreference,
  getDarkThemeName,
  getStoredColorSchemePreference,
  getSystemIsDark,
  resolveColorScheme,
  storeColorSchemePreference,
} from './colorScheme';
import { tokens } from './cunningham-tokens';

type Tokens = typeof tokens.themes.default &
  Partial<(typeof tokens.themes)[keyof typeof tokens.themes]>;
type ColorsTokens = Tokens['globals']['colors'];
type FontSizesTokens = Tokens['globals']['font']['sizes'];
type SpacingsTokens = Tokens['globals']['spacings'];
type ComponentTokens = Tokens['components'];
type ContextualTokens = Tokens['contextuals'];
export type Theme = keyof typeof tokens.themes;

interface ThemeState {
  /** Theme chosen by the operator (`FRONTEND_THEME`). */
  baseTheme: Theme;
  /** Effective color scheme: `light` when the theme has no dark variant. */
  colorScheme: ColorScheme;
  colorSchemePreference: ColorSchemePreference;
  colorsTokens: Partial<ColorsTokens>;
  componentTokens: ComponentTokens;
  contextualTokens: ContextualTokens;
  currentTokens: Partial<Tokens>;
  fontSizesTokens: Partial<FontSizesTokens>;
  isDarkModeAvailable: boolean;
  isSystemDark: boolean;
  spacingsTokens: Partial<SpacingsTokens>;
  /** Effective theme, applied on `<html>` by the CunninghamProvider. */
  theme: Theme;
  themeTokens: Partial<Tokens['globals']>;
}

interface ThemeStore extends ThemeState {
  /** Applies a preference stored elsewhere, by another tab. */
  applyColorSchemePreference: (preference: ColorSchemePreference) => void;
  setColorSchemePreference: (preference: ColorSchemePreference) => void;
  setSystemDark: (isSystemDark: boolean) => void;
  setTheme: (theme: Theme) => void;
}

export const getDarkTheme = (theme: Theme): Theme | undefined => {
  const darkTheme = getDarkThemeName(theme);
  return darkTheme in tokens.themes ? (darkTheme as Theme) : undefined;
};

/** A theme the operator picked that is itself the dark variant of another. */
const isDarkVariant = (theme: Theme) =>
  Object.keys(tokens.themes).some((name) => getDarkThemeName(name) === theme);

const getMergedTokens = (theme: Theme) => {
  return merge({}, tokens.themes['default'], tokens.themes[theme]);
};

const computeThemeState = (
  baseTheme: Theme,
  colorSchemePreference: ColorSchemePreference,
  isSystemDark: boolean,
): ThemeState => {
  const darkTheme = getDarkTheme(baseTheme);
  let colorScheme: ColorScheme = 'light';
  if (isDarkVariant(baseTheme)) {
    colorScheme = 'dark';
  } else if (darkTheme) {
    colorScheme = resolveColorScheme(colorSchemePreference, isSystemDark);
  }
  const theme = colorScheme === 'dark' && darkTheme ? darkTheme : baseTheme;
  const newTokens = getMergedTokens(theme);

  return {
    baseTheme,
    colorScheme,
    colorSchemePreference,
    colorsTokens: newTokens.globals.colors,
    componentTokens: newTokens.components,
    contextualTokens: newTokens.contextuals,
    currentTokens: tokens.themes[theme] as Partial<Tokens>,
    fontSizesTokens: newTokens.globals.font.sizes,
    isDarkModeAvailable: !!darkTheme,
    isSystemDark,
    spacingsTokens: newTokens.globals.spacings,
    theme,
    themeTokens: newTokens.globals,
  };
};

const DEFAULT_THEME: Theme = 'default';
const isBrowser = typeof window !== 'undefined';

// Read synchronously so that the first render already matches the class set
// by the inline script of `_document`.
const initialState = computeThemeState(
  DEFAULT_THEME,
  isBrowser ? getStoredColorSchemePreference() : 'auto',
  isBrowser ? getSystemIsDark() : false,
);

export const useCunninghamTheme = create<ThemeStore>((set, get) => ({
  ...initialState,
  applyColorSchemePreference: (preference: ColorSchemePreference) => {
    const { baseTheme, isSystemDark } = get();
    set(computeThemeState(baseTheme, preference, isSystemDark));
  },
  setColorSchemePreference: (preference: ColorSchemePreference) => {
    storeColorSchemePreference(preference);
    const { baseTheme, isSystemDark } = get();
    set(computeThemeState(baseTheme, preference, isSystemDark));
  },
  setSystemDark: (isSystemDark: boolean) => {
    const { baseTheme, colorSchemePreference } = get();
    set(computeThemeState(baseTheme, colorSchemePreference, isSystemDark));
  },
  setTheme: (theme: Theme) => {
    const { colorSchemePreference, isSystemDark } = get();
    set(computeThemeState(theme, colorSchemePreference, isSystemDark));
  },
}));
