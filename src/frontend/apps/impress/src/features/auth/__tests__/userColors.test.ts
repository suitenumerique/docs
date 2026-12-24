import { describe, expect, it } from 'vitest';

import {
  USER_PALETTES,
  createPaletteAssigner,
  paletteColors,
} from '../userColors';

describe('createPaletteAssigner', () => {
  it('hands out the palettes in the order the ids are met, for good', () => {
    const paletteOf = createPaletteAssigner();

    expect(paletteOf('alice')).toBe(USER_PALETTES[0]);
    expect(paletteOf('bob')).toBe(USER_PALETTES[1]);
    expect(paletteOf('alice')).toBe(USER_PALETTES[0]);
    expect(paletteOf('carol')).toBe(USER_PALETTES[2]);
  });

  it('reuses the palettes past the last one', () => {
    const paletteOf = createPaletteAssigner();
    USER_PALETTES.forEach((_, index) => paletteOf(`user-${index}`));

    expect(paletteOf('one-more')).toBe(USER_PALETTES[0]);
  });

  it('keeps apart the ids met by each assigner', () => {
    const first = createPaletteAssigner();
    const second = createPaletteAssigner();
    first('alice');

    expect(second('bob')).toBe(USER_PALETTES[0]);
  });
});

describe('paletteColors', () => {
  it('reads the marks, the text and the highlight colours of a palette', () => {
    expect(
      paletteColors('pink', {
        'pink-500': '#aa5f80',
        'pink-700': '#732e4f',
        'pink-300': '#e095b4',
      }),
    ).toEqual({
      colorSolid: '#aa5f80',
      color: '#732e4f',
      colorLight: '#e095b4',
    });
  });
});
