// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const template = readFileSync(
  new URL('./default.conf.template', import.meta.url),
  'utf8',
);

/**
 * The `location` blocks of the template, with their body. A block starts with
 * a `location` line ending in `{` (a regex may contain braces) and ends with
 * the closing brace that is indented like it.
 */
const locations = [
  ...template.matchAll(/^( *)location\s.*\{\n([\s\S]*?)^\1\}/gm),
].map(([, , body], index, all) => ({
  name: all[index][0].split('\n')[0].trim(),
  body,
}));

const FRAMED = 'Content-Security-Policy "frame-ancestors $frame_ancestors"';

describe('default.conf.template: clickjacking protection', () => {
  it('sends X-Frame-Options: DENY with the frame-ancestors of every page', () => {
    /**
     * `frame-ancestors` is the policy that says which sites may frame a page,
     * but the browsers that do not know it (Internet Explorer 11, browsers
     * before 2015) ignore it and would let any site frame the page:
     * clickjacking. They do know `X-Frame-Options`, which cannot name a site
     * and so, as DENY, makes them refuse every frame: embedding is not
     * supported there, and nothing is exposed.
     *
     * Sending DENY next to the policy does not block the sites the backend
     * allows: a browser that knows `frame-ancestors` ignores
     * `X-Frame-Options` when both are present. The two headers must stay
     * together: a page with the policy only is open to clickjacking in the
     * old browsers. As `add_header` is not inherited, each location repeats
     * them, and a new one is easily written with only one.
     */
    const framed = locations.filter(({ body }) => body.includes(FRAMED));

    // At least the pages of the app and the documents: the test must not pass
    // on a parser that finds no location.
    expect(framed.length).toBeGreaterThanOrEqual(2);
    for (const { name, body } of framed) {
      expect(body, name).toContain('add_header X-Frame-Options DENY always;');
    }
  });

  it('never allows a frame with X-Frame-Options', () => {
    /**
     * Only DENY is sent: SAMEORIGIN, or the obsolete ALLOW-FROM, would let
     * pages in frames that the backend did not allow, in the browsers that
     * rely on this header.
     */
    const values = [
      ...template.matchAll(/X-Frame-Options\s+(\S+?)\s+always;/g),
    ];

    expect(values.length).toBeGreaterThan(0);
    for (const [, value] of values) {
      expect(value).toBe('DENY');
    }
  });

  it('leaves the frame-ancestors of the CSP policy out of the framed pages', () => {
    /**
     * Browsers apply every policy they receive: the `frame-ancestors 'none'`
     * of `FRONTEND_CSP_POLICY` would refuse the frame the backend allows. The
     * framed pages send the policy without that directive.
     */
    for (const { name, body } of locations.filter(({ body }) =>
      body.includes(FRAMED),
    )) {
      expect(body, name).toContain('$csp_framed_enforce always;');
      expect(body, name).not.toContain('$csp_enforce always;');
      expect(body, name).not.toContain('$csp_report_only always;');
    }
  });
});
