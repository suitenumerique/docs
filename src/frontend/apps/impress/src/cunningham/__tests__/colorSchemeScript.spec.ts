import { readFileSync } from 'fs';
import path from 'path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  COLOR_SCHEME_SCRIPT_PATH,
  COLOR_SCHEME_STORAGE_KEY,
  DARK_COLOR_SCHEME_QUERY,
  THEME_CLASS_PREFIX,
  getDarkThemeName,
} from '../colorScheme';

// The script lives outside the bundle: run it as the browser would.
const script = readFileSync(
  path.join(__dirname, '../../../public', COLOR_SCHEME_SCRIPT_PATH),
  'utf8',
);
const DARK_CLASS = `${THEME_CLASS_PREFIX}${getDarkThemeName('default')}`;

const runScript = (isSystemDark: boolean) => {
  const matchMedia = vi.fn((query: string) => ({
    matches: query === DARK_COLOR_SCHEME_QUERY && isSystemDark,
  }));
  vi.stubGlobal('matchMedia', matchMedia);
  new Function(script)();
  return document.documentElement.classList.contains(DARK_CLASS);
};

describe('color scheme script of public/', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('follows the system without a stored preference', () => {
    expect(runScript(true)).toBe(true);
    document.documentElement.className = '';
    expect(runScript(false)).toBe(false);
  });

  it('applies the stored preference whatever the system', () => {
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'dark');
    expect(runScript(false)).toBe(true);

    document.documentElement.className = '';
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'light');
    expect(runScript(true)).toBe(false);
  });

  it('follows the system when the storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage disabled', 'SecurityError');
    });

    expect(runScript(true)).toBe(true);
  });
});
