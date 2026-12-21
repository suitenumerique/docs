import { Analytics } from '@/libs';
import { safeLocalStorage, safeSessionStorage } from '@/utils/storages';

import {
  AUTH_ERROR_CANNOT_ACCESS,
  HOME_URL,
  LOGIN_REFUSED_SESSION_STORAGE,
  LOGIN_URL,
  LOGOUT_URL,
  PATH_AUTH_SESSION_STORAGE,
  SILENT_LOGIN_RETRY,
} from './conf';

/**
 * Get the stored auth URL from session storage (per-tab)
 */
export const getAuthUrl = () => {
  const path_auth = safeSessionStorage.getItem(PATH_AUTH_SESSION_STORAGE);
  if (path_auth) {
    safeSessionStorage.removeItem(PATH_AUTH_SESSION_STORAGE);
    return path_auth;
  }
};

/**
 * Store the current path in session storage (per-tab) if it's not the
 * homepage or root, so we can redirect the user to this path after login.
 * Using sessionStorage ensures each tab independently tracks its own URL.
 */
export const setAuthUrl = () => {
  if (
    window.location.pathname !== '/' &&
    window.location.pathname !== `${HOME_URL}/`
  ) {
    safeSessionStorage.setItem(PATH_AUTH_SESSION_STORAGE, window.location.href);
  }
};

/**
 * Whether the backend refused the login in this tab. It sends the user back
 * with the reason in the url, which `keepLoginRefusal` moves to the session.
 */
export const isLoginRefused = () =>
  typeof window !== 'undefined' &&
  (new URLSearchParams(window.location.search).get('auth_error') ===
    AUTH_ERROR_CANNOT_ACCESS ||
    !!safeSessionStorage.getItem(LOGIN_REFUSED_SESSION_STORAGE));

/**
 * The url without the refusal, so a copy of it does not stop the login of
 * whoever opens it. Returns nothing when the url holds no refusal.
 */
export const removeLoginRefusalFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('auth_error') !== AUTH_ERROR_CANNOT_ACCESS) {
    return;
  }

  params.delete('auth_error');
  const search = params.toString();
  return `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
};

/**
 * Keep the refusal for the tab and return the url without it. Returns
 * nothing when the url holds no refusal.
 */
export const keepLoginRefusal = () => {
  const url = removeLoginRefusalFromUrl();
  if (url) {
    safeSessionStorage.setItem(LOGIN_REFUSED_SESSION_STORAGE, 'true');
  }
  return url;
};

export const resetLoginRefused = () => {
  safeSessionStorage.removeItem(LOGIN_REFUSED_SESSION_STORAGE);
};

export const gotoLogin = (withRedirect = true) => {
  if (withRedirect) {
    setAuthUrl();
  }

  window.location.replace(LOGIN_URL);
};

export const gotoSilentLogin = () => {
  // Already tried silent login, dont try again
  if (!hasTrySilent()) {
    const params = new URLSearchParams({
      silent: 'true',
      next: window.location.href,
    });

    safeLocalStorage.setItem(SILENT_LOGIN_RETRY, 'true');

    const REDIRECT = `${LOGIN_URL}?${params.toString()}`;
    window.location.replace(REDIRECT);
  }
};

export const hasTrySilent = () => {
  return !!safeLocalStorage.getItem(SILENT_LOGIN_RETRY);
};

export const resetSilent = () => {
  safeLocalStorage.removeItem(SILENT_LOGIN_RETRY);
};

export const gotoLogout = () => {
  // On a shared computer, the next person must not inherit the identity
  Analytics.reset();
  window.location.replace(LOGOUT_URL);
};
