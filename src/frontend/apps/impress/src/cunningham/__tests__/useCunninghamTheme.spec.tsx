import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COLOR_SCHEME_STORAGE_KEY } from '../colorScheme';
import { Theme, getDarkTheme, useCunninghamTheme } from '../useCunninghamTheme';

const resetStore = () => {
  const { setTheme, setColorSchemePreference, setSystemDark } =
    useCunninghamTheme.getState();
  setTheme('default');
  setSystemDark(false);
  setColorSchemePreference('auto');
};

describe('<useCunninghamTheme />', () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('changing theme update tokens', () => {
    expect(
      useCunninghamTheme.getState().currentTokens.globals?.font.families.base,
    ).toBe('Inter Variable, Roboto Flex Variable, sans-serif');

    // Change theme
    useCunninghamTheme.getState().setTheme('dsfr');

    expect(
      useCunninghamTheme.getState().currentTokens.globals?.font.families.base,
    ).toBe('Marianne, Inter Variable, Roboto Flex Variable, sans-serif');
  });

  it('finds the dark variant of the themes', () => {
    expect(getDarkTheme('default')).toBe('dark');
    expect(getDarkTheme('dsfr')).toBe('dsfr-dark');
    expect(getDarkTheme('dark')).toBeUndefined();
  });

  it('reports the dark scheme of a dark theme picked by the operator', () => {
    const { setColorSchemePreference, setTheme } =
      useCunninghamTheme.getState();

    setTheme('dark');
    setColorSchemePreference('light');

    expect(useCunninghamTheme.getState()).toMatchObject({
      baseTheme: 'dark',
      theme: 'dark',
      colorScheme: 'dark',
      isDarkModeAvailable: false,
    });
  });

  it('applies the dark variant of the operator theme', () => {
    const { setColorSchemePreference, setTheme } =
      useCunninghamTheme.getState();

    setColorSchemePreference('dark');
    expect(useCunninghamTheme.getState()).toMatchObject({
      baseTheme: 'default',
      theme: 'dark',
      colorScheme: 'dark',
    });
    expect(
      useCunninghamTheme.getState().contextualTokens.background.surface.primary,
    ).toBe('#2F303D');

    setTheme('dsfr');
    expect(useCunninghamTheme.getState()).toMatchObject({
      baseTheme: 'dsfr',
      theme: 'dsfr-dark',
      colorScheme: 'dark',
    });
    expect(
      useCunninghamTheme.getState().currentTokens.globals?.font.families.base,
    ).toBe('Marianne, Inter Variable, Roboto Flex Variable, sans-serif');

    setColorSchemePreference('light');
    expect(useCunninghamTheme.getState()).toMatchObject({
      theme: 'dsfr',
      colorScheme: 'light',
    });
  });

  it('follows the system color scheme in auto', () => {
    const { setSystemDark } = useCunninghamTheme.getState();

    expect(useCunninghamTheme.getState()).toMatchObject({
      colorSchemePreference: 'auto',
      theme: 'default',
      colorScheme: 'light',
    });

    setSystemDark(true);
    expect(useCunninghamTheme.getState()).toMatchObject({
      theme: 'dark',
      colorScheme: 'dark',
    });

    useCunninghamTheme.getState().setColorSchemePreference('light');
    setSystemDark(true);
    expect(useCunninghamTheme.getState().theme).toBe('default');
  });

  it('stays light when the theme has no dark variant', () => {
    const { setColorSchemePreference, setTheme } =
      useCunninghamTheme.getState();

    setColorSchemePreference('dark');
    setTheme('custom-theme' as Theme);

    expect(useCunninghamTheme.getState()).toMatchObject({
      baseTheme: 'custom-theme',
      theme: 'custom-theme',
      colorScheme: 'light',
      isDarkModeAvailable: false,
    });
  });

  it('persists the preference', () => {
    const { setColorSchemePreference } = useCunninghamTheme.getState();

    setColorSchemePreference('dark');
    expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');

    setColorSchemePreference('auto');
    expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBeNull();
  });

  it('starts from the stored preference', async () => {
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'dark');
    vi.resetModules();

    const { useCunninghamTheme: freshStore } =
      await import('../useCunninghamTheme');

    expect(freshStore.getState()).toMatchObject({
      colorSchemePreference: 'dark',
      theme: 'dark',
      colorScheme: 'dark',
    });
  });
});
