import { describe, expect, it } from 'vitest';

import { bareName, parseSpecifiers } from './plugin-packages.cjs';

describe('plugin-packages', () => {
  it('lists the comma-separated specifiers, without their empty entries', () => {
    expect(parseSpecifiers(' a , , @scope/b@1 ')).toEqual(['a', '@scope/b@1']);
    expect(parseSpecifiers(undefined)).toEqual([]);
  });

  it('strips the version of a plain or scoped specifier', () => {
    for (const version of ['', '@1.2.0', '@^1', '@~2', '@>=3', '@latest']) {
      expect(bareName(`name${version}`)).toBe('name');
      expect(bareName(`@scope/name${version}`)).toBe('@scope/name');
    }
  });
});
