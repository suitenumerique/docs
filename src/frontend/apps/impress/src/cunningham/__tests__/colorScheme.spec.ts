import { afterEach, describe, expect, it } from 'vitest';

import {
  COLOR_SCHEME_STORAGE_KEY,
  getDarkThemeName,
  getStoredColorSchemePreference,
  resolveColorScheme,
  storeColorSchemePreference,
} from '../colorScheme';

describe('colorScheme', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('resolves auto from the system color scheme', () => {
    expect(resolveColorScheme('auto', true)).toBe('dark');
    expect(resolveColorScheme('auto', false)).toBe('light');
  });

  it('keeps an explicit preference whatever the system', () => {
    expect(resolveColorScheme('light', true)).toBe('light');
    expect(resolveColorScheme('dark', false)).toBe('dark');
  });

  it('names the dark variant of a theme', () => {
    expect(getDarkThemeName('default')).toBe('dark');
    expect(getDarkThemeName('dsfr')).toBe('dsfr-dark');
  });

  it('persists the preference, auto being the default', () => {
    expect(getStoredColorSchemePreference()).toBe('auto');

    storeColorSchemePreference('dark');
    expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');
    expect(getStoredColorSchemePreference()).toBe('dark');

    storeColorSchemePreference('auto');
    expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBeNull();
    expect(getStoredColorSchemePreference()).toBe('auto');
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'sepia');

    expect(getStoredColorSchemePreference()).toBe('auto');
  });
});
