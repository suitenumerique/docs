/**
 * Browser frame detection, for the pages another application embeds.
 */

/**
 * Return `true` when the current window is embedded in an iframe.
 *
 * `window.self !== window.top` is the standard heuristic. A `ReferenceError`
 * guard covers exotic embedders that replace `window.top`.
 */
export const isFramed = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    // `window.top` access can throw cross-origin in rare sandboxed cases;
    // assume we are framed (fail toward the probe path).
    return true;
  }
};
