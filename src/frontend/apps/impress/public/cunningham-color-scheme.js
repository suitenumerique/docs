/**
 * Applies the dark theme before the first paint, avoiding a flash of the
 * light theme. Loaded synchronously by `_document`, from a file rather than
 * inline so that the Content-Security-Policy needs no 'unsafe-inline'.
 *
 * Plain script, outside the bundle: its values must match
 * `src/cunningham/colorScheme.ts` (checked by `colorSchemeScript.spec.ts`).
 * The operator theme is only known once the config is fetched, so it assumes
 * `default` until then.
 */
(function () {
  let preference = null;
  try {
    preference = localStorage.getItem('docs-color-scheme');
  } catch {
    // Storage disabled: automatic, as the app does
  }
  try {
    if (
      preference === 'dark' ||
      (preference !== 'light' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches)
    ) {
      document.documentElement.classList.add('cunningham-theme--dark');
    }
  } catch {
    // matchMedia unavailable: the app applies the theme on mount
  }
})();
