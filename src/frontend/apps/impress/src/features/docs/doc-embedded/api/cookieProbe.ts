/**
 * Cookie-probe helpers.
 *
 * The entry page runs a two-step probe in the iframe of the embedding
 * application to learn
 * whether this browser accepts partitioned cookies (`SameSite=None; Secure;
 * Partitioned`, CHIPS). `step=set` stores a short-lived probe cookie from the
 * Docs origin; `step=check` reads it back. When both succeed the browser
 * keeps the partitioned session cookie and the in-iframe session can be
 * trusted; otherwise the page offers to open itself in a new tab, where the
 * hand-off code opens a first-party session.
 *
 * Both calls are same-origin, but must be sent with `credentials: 'include'`
 * so the probe cookie is stored/echoed.
 */

import { EMBEDDED_COOKIE_PROBE_URL } from '../conf';

export interface CookieProbeResult {
  ok: boolean;
}

/** Set the probe cookie from the Docs origin, inside the frame of another application. */
export const setProbeCookie = async (): Promise<boolean> => {
  try {
    const response = await fetch(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, {
      credentials: 'include',
    });
    if (!response.ok) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

/** Check whether the probe cookie set at `step=set` came back. */
export const checkProbeCookie = async (): Promise<boolean> => {
  try {
    const response = await fetch(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      credentials: 'include',
    });
    if (!response.ok) {
      return false;
    }
    const data = (await response.json()) as CookieProbeResult;
    return data.ok === true;
  } catch {
    return false;
  }
};

/**
 * Run the full two-step cookie probe.
 *
 * Returns `true` when the browser accepted and echoed the partitioned probe
 * cookie — meaning the partitioned session cookie set on entry is
 * usable in the frame of another application.
 */
export const runCookieProbe = async (): Promise<boolean> => {
  const setOk = await setProbeCookie();
  if (!setOk) {
    return false;
  }
  return await checkProbeCookie();
};
