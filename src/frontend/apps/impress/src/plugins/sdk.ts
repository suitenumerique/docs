/**
 * The API Docs offers to its frontend plugins (``@docs/plugin-sdk``).
 *
 * DRAFT: the plugin system is experimental. This API can change or disappear
 * in any release of Docs, with no deprecation period, and a plugin shares the
 * versions of React, Next.js and the UI kit that Docs pins (see
 * documentation/third-party-apps.md for the risks).
 *
 * A plugin only imports Docs through this module: what it exports is the
 * contract Docs keeps for its plugins, whatever else changes inside Docs.
 */

export type { DocsPlugin } from './types';

// Calls to the API of Docs, with its session and CSRF token
export {
  APIError,
  baseApiUrl,
  errorCauses,
  fetchAPI,
  useAPIInfiniteQuery,
} from '@/api';
export type { APIList } from '@/api';

// The configuration of Docs (its FEATURES among others)
export { useConfig } from '@/core';

// The type of a document
export type { Doc } from '@/docs/doc-management';

// Pages embedded in another application
export { isFramed, useFrameResize } from '@/docs/doc-embedded';
