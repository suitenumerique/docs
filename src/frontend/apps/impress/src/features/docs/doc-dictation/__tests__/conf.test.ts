import { describe, expect, it } from 'vitest';

import { getDictationModel } from '../conf';
import { formatWords } from '../libs/formatWords';

describe('getDictationModel', () => {
  it.each([
    ['fr', { model: 'fr-de', language: 'fr' }],
    ['de-DE', { model: 'fr-de', language: 'de' }],
    ['en_US', { model: 'en-es-it-pt', language: 'en' }],
    ['nl', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('picks the model of the locale %s', (locale, expected) => {
    expect(getDictationModel(locale)).toEqual(expected);
  });
});

describe('formatWords', () => {
  it('separates the words, except the glued ones', () => {
    expect(
      formatWords([
        { text: 'Bonjour' },
        { text: ',', join: true },
        { text: 'Docs' },
      ]),
    ).toBe('Bonjour, Docs');
    expect(formatWords([])).toBe('');
  });
});
