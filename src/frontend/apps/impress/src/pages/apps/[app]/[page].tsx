import { useRouter } from 'next/router';
import { ComponentType, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
  const [Component, setComponent] = useState<ComponentType | null>();
  // The language the translations of the plugin were last loaded for: a page
  // already shown is remounted when it changes, as adding a bundle does not
  // re-render it.
  const [localeLanguage, setLocaleLanguage] = useState<string>();

  useEffect(() => {
    const load = Object.hasOwn(PLUGINS, app) ? PLUGINS[app] : undefined;
    if (!config || !app) {
      return;
    }
    if (!load) {
      setComponent(null);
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
          setComponent(null);
          return;
        }
        // The translations of the plugin for the language shown, or for its
        // base language (``de`` for ``de-de``) when it has none for the region.
        const locales = PLUGIN_LOCALES[app];
        const loadLocale =
          locales?.[language] ?? locales?.[language.split('-')[0]];
        if (loadLocale) {
          const resources = await loadLocale();
          if (cancelled) {
            return;
          }
          i18n.addResourceBundle(
            language,
            'translation',
            resources.default,
            true,
            true,
          );
        }
        setComponent(() => plugin.pages[page]);
        setLocaleLanguage(language);
      })
      .catch(() => {
        if (!cancelled) {
          setComponent(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [app, page, config, i18n, language]);

  if (Component === undefined) {
    return (
      <Box $height="100vh" $width="100vw" $align="center" $justify="center">
        <Loading />
      </Box>
    );
  }

  if (Component === null) {
    return <Page404 />;
  }

  return <Component key={localeLanguage} />;
};

export default Page;
