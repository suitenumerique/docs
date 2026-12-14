/**
 * Parse the DOCS_FRONTEND_PLUGINS environment variable into bare npm package
 * names, for plugins.mjs.
 *
 * DOCS_FRONTEND_PLUGINS lists, comma-separated, the packages of the plugins to
 * build into the frontend. Each entry may carry a version specifier following
 * the npm ``name@version`` convention (e.g. ``@scope/name@1.2.0`` or
 * ``name@^1``); the bare name is used to resolve the package and to emit the
 * lazy imports.
 */

/**
 * Split the environment value on commas, trim each entry and drop the empty
 * ones.
 *
 * @param {string | undefined} envValue the value of DOCS_FRONTEND_PLUGINS.
 * @returns {string[]} the raw plugin specifiers.
 */
const parseSpecifiers = (envValue = process.env.DOCS_FRONTEND_PLUGINS) =>
  (envValue || '')
    .split(',')
    .map((specifier) => specifier.trim())
    .filter(Boolean);

/**
 * Return the npm package name of a specifier, without its version suffix.
 *
 * The version is whatever follows the last ``@`` that is not the first
 * character, so ``name@1.2.0`` becomes ``name`` while ``@scope/name@1.2.0``
 * becomes ``@scope/name``. A scoped name with no version (``@scope/name``), a
 * plain name (``name``) and every range after a version (``^1``, ``~2``,
 * ``>=3``, ``latest``) keep the leading ``@`` of a scope untouched.
 *
 * @param {string} specifier a raw plugin specifier.
 * @returns {string} the bare npm package name.
 */
const bareName = (specifier) => {
  const at = specifier.lastIndexOf('@');
  // An ``@`` at index 0 is only the scope prefix of a scoped package; anything
  // past it is a version suffix to strip.
  return at > 0 ? specifier.slice(0, at) : specifier;
};

module.exports = { parseSpecifiers, bareName };
