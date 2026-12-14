/**
 * Redirect-URL validation for the entry page of an embedded session.
 *
 * The entry page reads a `next` parameter from the URL hash fragment
 * (client-side only, never seen by the backend). An attacker could craft a
 * hash with an arbitrary `next` value, so it must be validated before it is
 * used as a redirect target, to prevent open redirects.
 *
 * Only same-origin relative paths are accepted: the target must start with
 * `/` and resolve to the current origin. Resolving with `URL` also rejects
 * protocol-relative (`//host`) and backslash (`/\host`, which browsers read
 * as `//host`) targets.
 */

/** Return `true` when `path` is a safe same-origin relative URL. */
export const isSafeRedirectPath = (path: string): boolean => {
  if (!path.startsWith('/')) {
    return false;
  }
  try {
    return (
      new URL(path, window.location.origin).origin === window.location.origin
    );
  } catch {
    return false;
  }
};

/** Read and validate the `next` hash parameter, returning `undefined` if unsafe. */
export const parseNextFromHash = (hash: string): string | undefined => {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const next = params.get('next');
  if (!next) {
    return undefined;
  }
  return isSafeRedirectPath(next) ? next : undefined;
};
