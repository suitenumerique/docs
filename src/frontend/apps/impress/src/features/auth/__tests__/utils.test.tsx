import fetchMock from 'fetch-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Analytics } from '@/libs';

import { SILENT_LOGIN_RETRY } from '../conf';
import { gotoLogout, gotoSilentLogin } from '../utils';

// Add mock on window.location.replace
const mockReplace = vi.fn();
Object.defineProperty(window, 'location', {
  value: {
    ...window.location,
    replace: mockReplace,
    href: 'http://test.jest/',
  },
  writable: true,
  configurable: true,
});

const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

describe('utils', () => {
  afterEach(() => {
    vi.clearAllMocks();
    fetchMock.hardReset();
    mockReplace.mockClear();
    setItemSpy.mockClear();
    localStorage.clear();
  });

  it('checks logout resets the analytics and redirects to logout URL', async () => {
    const resetSpy = vi.spyOn(Analytics, 'reset');

    gotoLogout();

    expect(resetSpy).toHaveBeenCalledTimes(1);

    expect(mockReplace).toHaveBeenCalledWith(
      'http://test.jest/api/v1.0/logout/',
    );
  });

  it('checks the gotoSilentLogin', async () => {
    gotoSilentLogin();

    expect(mockReplace).toHaveBeenCalledWith(
      'http://test.jest/api/v1.0/authenticate/?silent=true&next=http%3A%2F%2Ftest.jest%2F',
    );
    expect(setItemSpy).toHaveBeenCalledWith(SILENT_LOGIN_RETRY, 'true');
  });

  it('does not try the silent login when localStorage is blocked', () => {
    const getter = vi
      .spyOn(window, 'localStorage', 'get')
      .mockImplementation(() => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      });

    gotoSilentLogin();

    expect(mockReplace).not.toHaveBeenCalled();
    getter.mockRestore();
  });
});
