/**
 * Configuration of the pages embedded in another application.
 */

import { baseApiUrl } from '@/api';

/** API of the embedded sessions (cookie probe, hand-off exchange). */
export const EMBEDDED_API_URL = `${baseApiUrl()}embedded/`;

/** `step=set|check` cookie-probe endpoint. */
export const EMBEDDED_COOKIE_PROBE_URL = `${EMBEDDED_API_URL}cookie-probe/`;

/** `POST {code}` hand-off exchange endpoint. */
export const EMBEDDED_SESSION_URL = `${EMBEDDED_API_URL}session/`;

/** The entry page, where an embedding application sends the browser. */
export const EMBEDDED_ENTRY_PATH = '/embedded/enter/';
