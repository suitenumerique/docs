import { afterEach, describe, expect, it, vi } from 'vitest';

import { safeLocalStorage, safeSessionStorage } from '../storages';

const securityError = () => {
  throw new DOMException('The operation is insecure.', 'SecurityError');
};

describe('storages', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  [
    { name: 'localStorage', storage: safeLocalStorage },
    { name: 'sessionStorage', storage: safeSessionStorage },
  ].forEach(({ name, storage }) => {
    it(`reads, writes and removes items of ${name}`, () => {
      storage.setItem('key', 'value');
      expect(storage.getItem('key')).toBe('value');

      storage.removeItem('key');
      expect(storage.getItem('key')).toBeNull();
      expect(storage.isAvailable()).toBe(true);
    });

    it(`does not throw when ${name} is blocked`, () => {
      vi.spyOn(window, name as 'localStorage', 'get').mockImplementation(
        securityError,
      );

      expect(storage.getItem('key')).toBeNull();
      expect(() => storage.setItem('key', 'value')).not.toThrow();
      expect(() => storage.removeItem('key')).not.toThrow();
      expect(storage.isAvailable()).toBe(false);
    });

    it(`does not throw when ${name} is null`, () => {
      vi.spyOn(window, name as 'localStorage', 'get').mockReturnValue(
        null as unknown as Storage,
      );

      expect(storage.getItem('key')).toBeNull();
      expect(() => storage.setItem('key', 'value')).not.toThrow();
      expect(storage.isAvailable()).toBe(false);
    });
  });

  it('does not throw when the storage is full', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException(
        'The quota has been exceeded.',
        'QuotaExceededError',
      );
    });

    expect(() => safeLocalStorage.setItem('key', 'value')).not.toThrow();
    expect(safeLocalStorage.isAvailable()).toBe(false);
  });
});
