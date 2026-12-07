import { useEffect } from 'react';

import {
  COLOR_SCHEME_STORAGE_KEY,
  DARK_COLOR_SCHEME_QUERY,
  getStoredColorSchemePreference,
} from './colorScheme';
import { useCunninghamTheme } from './useCunninghamTheme';

/**
 * Follows the color scheme of the system (for the `auto` preference) and the
 * preference changed in another tab.
 */
export const useColorSchemeListener = () => {
  const setSystemDark = useCunninghamTheme((state) => state.setSystemDark);
  const applyColorSchemePreference = useCunninghamTheme(
    (state) => state.applyColorSchemePreference,
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = window.matchMedia(DARK_COLOR_SCHEME_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };

    setSystemDark(mediaQuery.matches);
    mediaQuery.addEventListener('change', onChange);

    return () => {
      mediaQuery.removeEventListener('change', onChange);
    };
  }, [setSystemDark]);

  // Applied without being stored again: writing back what another tab stored
  // could overwrite a newer choice made meanwhile.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === COLOR_SCHEME_STORAGE_KEY || event.key === null) {
        applyColorSchemePreference(getStoredColorSchemePreference());
      }
    };

    window.addEventListener('storage', onStorage);
    // Catches a change made by another tab before the listener was added
    applyColorSchemePreference(getStoredColorSchemePreference());

    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, [applyColorSchemePreference]);
};
