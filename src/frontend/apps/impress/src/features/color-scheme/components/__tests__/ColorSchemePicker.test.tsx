import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  COLOR_SCHEME_STORAGE_KEY,
  Theme,
  useCunninghamTheme,
} from '@/cunningham';
import { AppWrapper } from '@/tests/utils';

import { ColorSchemePicker } from '../ColorSchemePicker';

describe('<ColorSchemePicker />', () => {
  beforeEach(() => {
    useCunninghamTheme.getState().setTheme('default');
    useCunninghamTheme.getState().setColorSchemePreference('auto');
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('switches the color scheme', async () => {
    const user = userEvent.setup();

    render(<ColorSchemePicker />, { wrapper: AppWrapper });

    await user.click(
      screen.getByRole('button', { name: 'Color scheme: Automatic' }),
    );

    expect(
      await screen.findByRole('menuitem', { name: /Light/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: /Dark/ }));

    expect(useCunninghamTheme.getState()).toMatchObject({
      colorSchemePreference: 'dark',
      theme: 'dark',
    });
    expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');
    expect(
      screen.getByRole('button', { name: 'Color scheme: Dark' }),
    ).toBeInTheDocument();
  });

  it('is hidden when the theme has no dark variant', () => {
    act(() => {
      useCunninghamTheme.getState().setTheme('custom-theme' as Theme);
    });

    render(<ColorSchemePicker />, { wrapper: AppWrapper });

    expect(
      screen.queryByRole('button', { name: /Color scheme/ }),
    ).not.toBeInTheDocument();
  });
});
