import { type i18n as I18n, createInstance } from 'i18next';
import { useRouter } from 'next/router';
import { ComponentType, useEffect, useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';

import { Box, Loading } from '@/components';
import { useConfig } from '@/core';
import Page404 from '@/pages/404';
import { PLUGINS, PLUGIN_LOCALES } from '@/plugins/registry.generated';

/**
 * Page of a frontend plugin: ``/apps/<app>/<page>/`` shows the page ``page``
 * of the plugin ``app``, built into the frontend (``scripts/plugins.mjs``).
 *
 * The plugin is loaded on this page only. It 404s when no plugin has that
 * name or that page, or when the backend does not show the application of
 * that name (the third-party application of the plugin is not installed).
 */
const Page = () => {
  const { query } = useRouter();
  const { data: config } = useConfig();
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const app = typeof query.app === 'string' ? query.app : '';
  const page = typeof query.page === 'string' ? query.page : '';
  // undefined while loading, null when there is nothing to show
  const [loaded, setLoaded] = useState<{
    Component: ComponentType;
    i18n: I18n;
  } | null>();

  useEffect(() => {
    const load = Object.hasOwn(PLUGINS, app) ? PLUGINS[app] : undefined;
    if (!config || !app) {
      return;
    }
    if (!load) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    void load()
      .then(async ({ default: plugin }) => {
        if (cancelled) {
          return;
        }
        if (
          !config.FEATURES?.includes(app) ||
          !Object.hasOwn(plugin.pages, page)
        ) {
          setLoaded(null);
          return;
        }
        // The translations of the plugin for the language shown, or for its
        // base language (``de`` for ``de-de``) when it has none for the region.
        const locales = PLUGIN_LOCALES[app];
        const loadLocale =
          locales?.[language] ?? locales?.[language.split('-')[0]];
        const resources = await loadLocale?.();
        const pluginI18n = createInstance();
        await pluginI18n.init({
          lng: language,
          fallbackLng: false,
          resources: { [language]: { translation: resources?.default ?? {} } },
          keySeparator: false,
          nsSeparator: false,
          interpolation: { escapeValue: false },
        });
        if (!cancelled) {
          setLoaded({ Component: plugin.pages[page], i18n: pluginI18n });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [app, page, config, language]);

  if (loaded === undefined) {
    return (
      <Box $height="100vh" $width="100vw" $align="center" $justify="center">
        <Loading />
      </Box>
    );
  }

  if (loaded === null) {
    return <Page404 />;
  }

  const { Component, i18n: pluginI18n } = loaded;
  return (
    <I18nextProvider i18n={pluginI18n}>
      <Component key={pluginI18n.language} />
    </I18nextProvider>
  );
};

export default Page;
