import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COLOR_SCHEME_STORAGE_KEY } from '../colorScheme';
import { useColorSchemeListener } from '../useColorSchemeListener';
import { useCunninghamTheme } from '../useCunninghamTheme';

let listeners: ((event: MediaQueryListEvent) => void)[] = [];

const mockMatchMedia = (matches: boolean) => {
  listeners = [];
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      addEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) =>
        listeners.push(cb),
      removeEventListener: (
        _: string,
        cb: (event: MediaQueryListEvent) => void,
      ) => {
        listeners = listeners.filter((listener) => listener !== cb);
      },
    })),
  );
};

describe('useColorSchemeListener', () => {
  beforeEach(() => {
    useCunninghamTheme.getState().setTheme('default');
    useCunninghamTheme.getState().setColorSchemePreference('auto');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('follows the system color scheme live', () => {
    mockMatchMedia(true);

    const { unmount } = renderHook(() => useColorSchemeListener());

    expect(useCunninghamTheme.getState().theme).toBe('dark');

    act(() => {
      listeners.forEach((listener) =>
        listener({ matches: false } as MediaQueryListEvent),
      );
    });

    expect(useCunninghamTheme.getState().theme).toBe('default');

    unmount();
    expect(listeners).toHaveLength(0);
  });

  it('applies the preference changed in another tab', () => {
    mockMatchMedia(false);

    renderHook(() => useColorSchemeListener());

    expect(useCunninghamTheme.getState().theme).toBe('default');

    act(() => {
      localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'dark');
      window.dispatchEvent(
        new StorageEvent('storage', { key: COLOR_SCHEME_STORAGE_KEY }),
      );
    });

    expect(useCunninghamTheme.getState()).toMatchObject({
      colorSchemePreference: 'dark',
      theme: 'dark',
    });
  });

  it('applies the preference without storing it again', () => {
    mockMatchMedia(false);
    renderHook(() => useColorSchemeListener());
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'dark');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: COLOR_SCHEME_STORAGE_KEY }),
      );
    });

    expect(useCunninghamTheme.getState().colorSchemePreference).toBe('dark');
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('applies a preference stored by another tab before it listened', () => {
    mockMatchMedia(false);
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, 'dark');

    renderHook(() => useColorSchemeListener());

    expect(useCunninghamTheme.getState()).toMatchObject({
      colorSchemePreference: 'dark',
      theme: 'dark',
    });
  });
});
