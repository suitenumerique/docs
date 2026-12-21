/**
 * @fileOverview This module provides utilities to interact with local storage safely.
 */

interface SyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  isAvailable(): boolean;
}

const PROBE_KEY = 'storage-probe';

/**
 * Wraps a Web Storage so that it never throws.
 * Accessing the storage throws when `window` is not defined and in a browser
 * that blocks the site's cookies (SecurityError). Writing also throws when the
 * storage is full (QuotaExceededError). The app then runs without storage:
 * reads return null and writes are lost.
 */
const createSafeStorage = (getStorage: () => Storage): SyncStorage => {
  const attempt = <T>(action: (storage: Storage) => T, fallback: T): T => {
    try {
      return action(getStorage());
    } catch {
      return fallback;
    }
  };

  return {
    getItem: (key) => attempt((storage) => storage.getItem(key), null),
    setItem: (key, value) =>
      attempt((storage) => storage.setItem(key, value), undefined),
    removeItem: (key) =>
      attempt((storage) => storage.removeItem(key), undefined),
    /** Whether an item written now can be read later. */
    isAvailable: () =>
      attempt((storage) => {
        storage.setItem(PROBE_KEY, PROBE_KEY);
        storage.removeItem(PROBE_KEY);
        return true;
      }, false),
  };
};

/**
 * @namespace safeLocalStorage
 * @description A utility for safely interacting with localStorage.
 */
export const safeLocalStorage = createSafeStorage(() => window.localStorage);

/**
 * @namespace safeSessionStorage
 * @description A utility for safely interacting with sessionStorage.
 * sessionStorage is scoped to the current browser tab, making it suitable
 * for per-tab state that should not be shared across tabs.
 */
export const safeSessionStorage = createSafeStorage(
  () => window.sessionStorage,
);
