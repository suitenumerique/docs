import { describe, expect, it } from 'vitest';

import { isSafeRedirectPath, parseNextFromHash } from '../utils/redirect';

describe('isSafeRedirectPath', () => {
  it('accepts a plain same-origin relative path', () => {
    expect(isSafeRedirectPath('/docs/abc-123/')).toBe(true);
  });

  it('rejects a protocol-relative path (open redirect via //host)', () => {
    expect(isSafeRedirectPath('//evil.example/phish')).toBe(false);
  });

  it('rejects a path without a leading slash', () => {
    expect(isSafeRedirectPath('docs/abc/')).toBe(false);
  });

  it('rejects an absolute external URL', () => {
    expect(isSafeRedirectPath('https://evil.example/')).toBe(false);
  });

  it('rejects a backslash path that browsers read as //host', () => {
    expect(isSafeRedirectPath('/\\evil.example/phish')).toBe(false);
  });

  it('accepts a colon inside a same-origin path', () => {
    // Still a path on this origin, not a scheme: `/javascript:x` is harmless.
    expect(isSafeRedirectPath('/docs/a:b/')).toBe(true);
    expect(isSafeRedirectPath('/javascript:alert(1)')).toBe(true);
  });
});

describe('parseNextFromHash', () => {
  it.each([
    '#code=abc&next=%2Fdocs%2F1%2F',
    '#next=%2Fdocs%2F1%2F&code=abc',
    '#next=%2Fdocs%2F1%2F',
  ])('returns the next param when present and safe, in %s', (hash) => {
    expect(parseNextFromHash(hash)).toBe('/docs/1/');
  });

  it('returns undefined when next is absent', () => {
    expect(parseNextFromHash('#code=abc')).toBeUndefined();
  });

  it('returns undefined when next is an unsafe open-redirect target', () => {
    expect(
      parseNextFromHash('#code=abc&next=%2F%2Fevil.example%2F'),
    ).toBeUndefined();
  });

  it('works without a leading #', () => {
    expect(parseNextFromHash('next=%2Fdocs%2F1%2F')).toBe('/docs/1/');
  });
});
