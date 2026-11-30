import { describe, expect, it } from 'vitest';

describe('zodJitless', () => {
  it('skips the zod eval probe of the AI SDK, refused by the CSP', async () => {
    await import('../zodJitless');
    await import('ai');
    const { util } = await import('zod/v4/core');

    expect(util.allowsEval.value).toBe(false);
  });
});
