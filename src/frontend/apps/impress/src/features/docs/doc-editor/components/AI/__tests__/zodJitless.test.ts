import { describe, expect, it } from 'vitest';

describe('zodJitless', () => {
  // Through the AI index, so that the test fails if it stops loading the module
  // first; loading the AI SDK is slow.
  it('skips the zod eval probe of the AI SDK, refused by the CSP', async () => {
    await import('..');
    const { util } = await import('zod/v4/core');

    expect(util.allowsEval.value).toBe(false);
  }, 30000);
});
