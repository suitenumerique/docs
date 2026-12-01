import { Loader } from '@gouvfr-lasuite/ui-components';
import Head from 'next/head';
import Script from 'next/script';
import { PropsWithChildren, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Box } from '@/components';
import { useCunninghamTheme } from '@/cunningham';
import { sweepLocalDocs } from '@/docs/doc-management/localDocs';
import { useAuthQuery } from '@/features/auth';
import {
  useCustomTranslations,
  useSynchronizedLanguage,
} from '@/features/language';
import { useAnalytics } from '@/libs';
import { useSentryStore } from '@/stores/useSentryStore';
import { isFrontendBehindBackend } from '@/utils/version';

import { useConfig } from './api/useConfig';

export const ConfigProvider = ({ children }: PropsWithChildren) => {
  const { data: conf } = useConfig();
  const { data: user } = useAuthQuery();
  const { setSentry } = useSentryStore();
  const { setTheme } = useCunninghamTheme();
  const { changeLanguageSynchronized } = useSynchronizedLanguage();
  const { customizeTranslations } = useCustomTranslations();
  const { AnalyticsProvider } = useAnalytics();
  const { i18n } = useTranslation();
  const languageSynchronized = useRef(false);
  const analyticsRegistering = useRef(false);
  const [isAnalyticsReady, setIsAnalyticsReady] = useState(false);
  const favicon = conf?.theme_customization?.favicon;

  useEffect(() => {
    if (!user || languageSynchronized.current) {
      return;
    }

    const targetLanguage =
      user?.language ?? i18n.resolvedLanguage ?? i18n.language;

    void changeLanguageSynchronized(targetLanguage, user).then(() => {
      languageSynchronized.current = true;
    });
  }, [user, i18n.resolvedLanguage, i18n.language, changeLanguageSynchronized]);

  useEffect(() => {
    if (!conf?.theme_customization?.translations) {
      return;
    }

    customizeTranslations(conf.theme_customization.translations);
  }, [conf?.theme_customization?.translations, customizeTranslations]);

  useEffect(() => {
    if (!conf?.SENTRY_DSN) {
      return;
    }

    setSentry(conf.SENTRY_DSN, conf.ENVIRONMENT);
  }, [conf?.SENTRY_DSN, conf?.ENVIRONMENT, setSentry]);

  useEffect(() => {
    if (!conf?.FRONTEND_THEME) {
      return;
    }

    setTheme(conf.FRONTEND_THEME);
  }, [conf?.FRONTEND_THEME, setTheme]);

  /**
   * Offline local document sweep based on retention days.
   */
  useEffect(() => {
    if (!conf?.COLLABORATION_LOCAL_DOC_RETENTION_DAYS) {
      return;
    }
    void sweepLocalDocs(conf.COLLABORATION_LOCAL_DOC_RETENTION_DAYS);
  }, [conf?.COLLABORATION_LOCAL_DOC_RETENTION_DAYS]);

  /**
   * The app waits for the analytics: PostHog must be initialised on the
   * first page to identify the user and evaluate the feature flags, and
   * registering it later would remount the app under its provider.
   */
  const isConfLoaded = !!conf;
  const posthogKey = conf?.POSTHOG_KEY;
  const posthogHost = conf?.POSTHOG_HOST;
  const posthogCapturePageview = conf?.POSTHOG_CAPTURE_PAGEVIEW;
  useEffect(() => {
    if (!isConfLoaded || analyticsRegistering.current) {
      return;
    }

    analyticsRegistering.current = true;

    if (!posthogKey || !posthogHost) {
      setIsAnalyticsReady(true);
      return;
    }

    void import('@/services')
      .then(({ PostHogAnalytic }) => {
        new PostHogAnalytic({
          key: posthogKey,
          host: posthogHost,
          capturePageview: posthogCapturePageview,
        });
      })
      .catch((error) => {
        console.error('Failed to load PostHog', error);
      })
      .finally(() => {
        setIsAnalyticsReady(true);
      });
  }, [isConfLoaded, posthogKey, posthogHost, posthogCapturePageview]);

  useEffect(() => {
    const frontendVersion = process.env.NEXT_PUBLIC_APP_VERSION;

    // Only a frontend older than the backend can be fixed by a reload. When it
    // is equal or newer (e.g. during a rollout where the frontend ships first),
    // or a version cannot be parsed (backend "NA"), reloading is useless.
    if (
      !conf?.RELEASE_VERSION ||
      !frontendVersion ||
      !isFrontendBehindBackend(frontendVersion, conf.RELEASE_VERSION)
    ) {
      return;
    }

    // Avoid infinite reload loops: only reload once per backend version
    const RELOAD_VERSION_KEY = 'reload-version';
    try {
      const reloadedForVersion = sessionStorage.getItem(RELOAD_VERSION_KEY);
      if (reloadedForVersion === conf.RELEASE_VERSION) {
        return;
      }

      sessionStorage.setItem(RELOAD_VERSION_KEY, conf.RELEASE_VERSION);
      window.location.reload();
    } catch {
      console.warn('Failed to access sessionStorage for version reload logic');
    }
  }, [conf?.RELEASE_VERSION]);

  if (!conf || !isAnalyticsReady) {
    return (
      <Box $height="100vh" $width="100vw" $align="center" $justify="center">
        <Loader />
      </Box>
    );
  }

  return (
    <>
      {conf?.FRONTEND_CSS_URL && (
        <Head>
          <link rel="stylesheet" href={conf?.FRONTEND_CSS_URL} />
        </Head>
      )}
      {conf?.FRONTEND_JS_URL && (
        <Script src={conf?.FRONTEND_JS_URL} strategy="afterInteractive" />
      )}
      {favicon?.light.href && (
        <Head>
          <link
            rel="icon"
            media="(prefers-color-scheme: light)"
            {...favicon.light}
          />
        </Head>
      )}
      {favicon?.dark.href && (
        <Head>
          <link
            rel="icon"
            media="(prefers-color-scheme: dark)"
            {...favicon.dark}
          />
        </Head>
      )}
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <AnalyticsProvider>{children}</AnalyticsProvider>
    </>
  );
};
