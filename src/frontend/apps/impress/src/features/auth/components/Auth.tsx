import { useRouter } from 'next/router';
import { PropsWithChildren, useEffect, useMemo, useState } from 'react';

import { Loading } from '@/components';
import { useConfig } from '@/core';

import { ACCESS_REFUSED_URL, HOME_URL } from '../conf';
import { useAuth } from '../hooks';
import {
  getAuthUrl,
  gotoLogin,
  gotoSilentLogin,
  hasTrySilent,
  isLoginRefused,
  keepLoginRefusal,
  removeLoginRefusalFromUrl,
  resetLoginRefused,
  resetSilent,
} from '../utils';

import { FirstConnection } from './FirstConnection';

export const Auth = ({ children }: PropsWithChildren) => {
  const {
    isAuthLoading,
    pathAllowed,
    authenticated,
    hasInitiallyLoaded,
    user,
    authError,
  } = useAuth();
  const [isRedirecting, setIsRedirecting] = useState(false);
  const { data: config } = useConfig();
  const { replace, pathname, asPath } = useRouter();
  /**
   * The backend refused the login: trying again would loop through the
   * identity provider, which still has a session
   */
  const isAccessRefused =
    hasInitiallyLoaded &&
    !authenticated &&
    (pathname === ACCESS_REFUSED_URL || isLoginRefused());
  const shouldTrySilentLogin = useMemo(
    () =>
      !authenticated &&
      !authError &&
      !isAccessRefused &&
      !hasTrySilent() &&
      !isAuthLoading &&
      !isRedirecting &&
      config?.FRONTEND_SILENT_LOGIN_ENABLED,
    [
      authenticated,
      authError,
      isAccessRefused,
      isAuthLoading,
      isRedirecting,
      config?.FRONTEND_SILENT_LOGIN_ENABLED,
    ],
  );
  const shouldTryLogin =
    !authenticated &&
    !authError &&
    !isAccessRefused &&
    !isAuthLoading &&
    !isRedirecting &&
    !pathAllowed;

  /**
   * If the user is authenticated and initially wanted to access a specific page, redirect him to that page now.
   */
  useEffect(() => {
    if (!authenticated || isRedirecting) {
      return;
    }

    if (hasTrySilent()) {
      resetSilent();
    }
    resetLoginRefused();

    const authUrl = getAuthUrl();
    if (authUrl) {
      setIsRedirecting(true);
      void replace(authUrl).then(() => setIsRedirecting(false));
      return;
    }

    const url = removeLoginRefusalFromUrl();
    if (url) {
      void replace(url, undefined, { shallow: true });
    }
  }, [authenticated, isRedirecting, pathname, replace]);

  /**
   * If the user is not authenticated and not on a allowed pages
   */
  useEffect(() => {
    if (shouldTrySilentLogin) {
      setIsRedirecting(true);
      gotoSilentLogin();
      return;
    }

    if (!shouldTryLogin) {
      return;
    }

    /**
     * The homepage feature is enabled, redirect them to the homepage
     */
    if (config?.FRONTEND_HOMEPAGE_FEATURE_ENABLED) {
      if (pathname !== HOME_URL) {
        setIsRedirecting(true);
        window.location.replace(HOME_URL);
      }

      return;
    }

    /**
     * Redirect them to login page
     */
    setIsRedirecting(true);
    gotoLogin();
  }, [
    config?.FRONTEND_HOMEPAGE_FEATURE_ENABLED,
    pathname,
    shouldTryLogin,
    shouldTrySilentLogin,
  ]);

  /**
   * If the user could not be loaded, show an error page instead of
   * sending them to the login page, which would bring them back here
   */
  useEffect(() => {
    if (!authError || pathAllowed || isRedirecting) {
      return;
    }

    setIsRedirecting(true);
    // No status: the request itself failed (offline, network error)
    const errorUrl =
      authError.status === 502 || !authError.status
        ? '/offline'
        : `/500?from=${encodeURIComponent(asPath)}`;
    void replace(errorUrl).finally(() => setIsRedirecting(false));
  }, [authError, pathAllowed, isRedirecting, asPath, replace]);

  /**
   * If the backend refused the login on a page that needs one, explain why.
   * The pages open to everyone, like a public document, stay readable.
   */
  useEffect(() => {
    if (!isAccessRefused || isRedirecting) {
      return;
    }

    // Explained: the next page that needs a login tries it again, in case
    // the user was granted access since
    if (pathname === ACCESS_REFUSED_URL) {
      resetLoginRefused();
      return;
    }

    if (pathAllowed) {
      const url = keepLoginRefusal();
      if (url) {
        void replace(url, undefined, { shallow: true });
      }
      return;
    }

    setIsRedirecting(true);
    void replace(ACCESS_REFUSED_URL).finally(() => setIsRedirecting(false));
  }, [isAccessRefused, pathAllowed, pathname, isRedirecting, replace]);

  const shouldShowLoader =
    !hasInitiallyLoaded ||
    isRedirecting ||
    (!authenticated && !pathAllowed) ||
    shouldTrySilentLogin;

  if (shouldShowLoader) {
    return <Loading $height="100vh" $width="100vw" />;
  }

  return (
    <>
      {children}
      {user && user.is_first_connection && <FirstConnection />}
    </>
  );
};
