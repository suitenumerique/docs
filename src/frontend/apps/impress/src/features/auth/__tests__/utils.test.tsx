import fetchMock from 'fetch-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Analytics } from '@/libs';

import { LOGIN_REFUSED_SESSION_STORAGE, SILENT_LOGIN_RETRY } from '../conf';
import {
  gotoLogout,
  gotoSilentLogin,
  isLoginRefused,
  keepLoginRefusal,
} from '../utils';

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
    sessionStorage.clear();
    window.location.pathname = '/';
    window.location.search = '';
    window.location.hash = '';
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

  it.each([
    ['?auth_error=user_cannot_access_app', false, true],
    ['?q=1&auth_error=user_cannot_access_app', false, true],
    ['?auth_error=other', false, false],
    ['', false, false],
    ['', true, true],
  ])(
    'tells whether the login was refused (url %s, kept: %s)',
    (search, kept, refused) => {
      window.location.search = search;
      if (kept) {
        sessionStorage.setItem(LOGIN_REFUSED_SESSION_STORAGE, 'true');
      }

      expect(isLoginRefused()).toBe(refused);
    },
  );

  it('keeps the refusal for the tab and removes it from the url', () => {
    window.location.pathname = '/docs/abc/';
    window.location.search = '?q=1&auth_error=user_cannot_access_app';
    window.location.hash = '#title';

    expect(keepLoginRefusal()).toBe('/docs/abc/?q=1#title');
    expect(sessionStorage.getItem(LOGIN_REFUSED_SESSION_STORAGE)).toBe('true');

    window.location.search = '?q=1';
    expect(isLoginRefused()).toBe(true);
  });

  it('keeps nothing when the url holds no refusal', () => {
    window.location.search = '?auth_error=other';

    expect(keepLoginRefusal()).toBeUndefined();
    expect(sessionStorage.getItem(LOGIN_REFUSED_SESSION_STORAGE)).toBeNull();
  });
});
