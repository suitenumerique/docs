import { ComponentType } from 'react';

/**
 * A frontend plugin of Docs: the pages of a third-party application, built
 * into the frontend (see ``scripts/plugins.mjs``) and shown at
 * ``/apps/<name>/<page>/``.
 *
 * DRAFT: experimental, this interface can change without notice (see
 * documentation/third-party-apps.md).
 */
export interface DocsPlugin {
  /** The pages of the plugin, by name. */
  pages: Record<string, ComponentType>;
}

/** Load a plugin, lazily: its code is a chunk of its own. */
export type DocsPluginLoader = () => Promise<{ default: DocsPlugin }>;

/** Load the locale file of a plugin for a language, lazily. */
export type DocsPluginLocaleLoader = () => Promise<{
  default: Record<string, string>;
}>;
