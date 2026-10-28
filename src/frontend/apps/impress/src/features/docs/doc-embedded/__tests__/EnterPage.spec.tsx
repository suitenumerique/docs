import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

vi.mock('next/head', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@/docs/doc-embedded', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  EmbeddedEnter: ({ code, nextUrl }: { code?: string; nextUrl?: string }) => (
    <div data-testid="enter">
      {String(code)}|{String(nextUrl)}
    </div>
  ),
}));

// Importing after the mocks are declared.

import Page from '../../../../pages/embedded/enter';

describe('embedded entry page', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/embedded/enter/?lang=fr');
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('reads the code and the target from the hash, then removes the hash', async () => {
    window.location.hash = '#code=a-code&next=%2Fdocs%2F42%2F';

    render(<Page />, { wrapper: AppWrapper });

    expect(await screen.findByText('a-code|/docs/42/')).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(window.location.pathname + window.location.search).toBe(
      '/embedded/enter/?lang=fr',
    );
  });

  it('reads a code that is not first in the hash, and drops an unsafe target', async () => {
    window.location.hash = '#next=%2F%2Fevil.example%2F&code=a-code';

    render(<Page />, { wrapper: AppWrapper });

    expect(await screen.findByText('a-code|undefined')).toBeInTheDocument();
  });

  it('has no code when the hash holds none', async () => {
    render(<Page />, { wrapper: AppWrapper });

    expect(await screen.findByText('undefined|undefined')).toBeInTheDocument();
  });

  it('titles the page', async () => {
    render(<Page />, { wrapper: AppWrapper });
    await screen.findByTestId('enter');

    expect(document.querySelector('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'Open Docs - Docs',
    );
  });
});
