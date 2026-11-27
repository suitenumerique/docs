import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, test, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { ErrorPage } from '../ErrorPage';

// Outside of Next, `Head` renders nothing: render its children to see them.
vi.mock('next/head', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="head">{children}</div>
  ),
}));

vi.mock('next/router', async () => ({
  ...(await vi.importActual('next/router')),
  useRouter: () => ({ push: vi.fn() }),
}));

const props = {
  illustration: null,
  title: 'Something broke',
  description: 'Try again later',
};

describe('<ErrorPage />', () => {
  test('it is a page of its own by default', () => {
    render(<ErrorPage {...props} />, { wrapper: AppWrapper });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Something broke' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('head')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Refresh page' }),
    ).toBeInTheDocument();
  });

  test('it stays a section of the page when inline', () => {
    render(<ErrorPage {...props} inline />, { wrapper: AppWrapper });

    expect(
      screen.getByRole('heading', { level: 2, name: 'Something broke' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('head')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Home' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Refresh page' }),
    ).toBeInTheDocument();
  });

  test('it shows no action when inline and a refresh cannot help', () => {
    render(<ErrorPage {...props} inline hideRefresh />, {
      wrapper: AppWrapper,
    });

    expect(screen.getByText('Try again later')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
