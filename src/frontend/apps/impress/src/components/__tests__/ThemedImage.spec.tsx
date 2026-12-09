import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useCunninghamTheme } from '@/cunningham';

import { ThemedImage } from '../ThemedImage';

describe('<ThemedImage />', () => {
  beforeEach(() => {
    useCunninghamTheme.getState().setTheme('default');
    useCunninghamTheme.getState().setColorSchemePreference('light');
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('swaps to the dark variant with the dark color scheme', () => {
    render(
      <ThemedImage
        src="/assets/icon-docs.svg"
        dark={{ src: '/assets/icon-docs-dark.svg' }}
        alt="Docs"
        width={40}
        height={40}
        withTitle
      />,
    );

    const image = screen.getByRole('img', { name: 'Docs' });
    expect(image.getAttribute('src')).toContain('icon-docs.svg');
    expect(image).not.toHaveAttribute('withTitle');

    act(() => {
      useCunninghamTheme.getState().setColorSchemePreference('dark');
    });

    expect(image.getAttribute('src')).toContain('icon-docs-dark.svg');
  });

  it('keeps the image without a dark variant', () => {
    useCunninghamTheme.getState().setColorSchemePreference('dark');

    render(
      <ThemedImage src="/assets/logo.png" alt="Logo" width={40} height={40} />,
    );

    expect(
      screen.getByRole('img', { name: 'Logo' }).getAttribute('src'),
    ).toContain('logo.png');
  });
});
