import { render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { act } from 'react-dom/test-utils';
import { useTranslation } from 'react-i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const Hello = () => {
  const { t } = useTranslation();
  return <div>{t('hello from the plugin')}</div>;
};

const mockQuery = vi.fn();
vi.mock('next/router', () => ({
  useRouter: () => ({ query: mockQuery() }),
}));

const mockUseConfig = vi.fn();
vi.mock('@/core', () => ({
  useConfig: () => mockUseConfig(),
}));

vi.mock('@/pages/404', () => ({
  default: () => <div>page not found</div>,
}));

vi.mock('@/plugins/registry.generated', () => ({
  PLUGINS: {
    someapp: () =>
      Promise.resolve({
        default: {
          pages: { hello: Hello },
        },
      }),
  },
  PLUGIN_LOCALES: {
    someapp: {
      fr: () =>
        Promise.resolve({
          default: { 'hello from the plugin': 'bonjour du plugin' },
        }),
    },
  },
}));

// Importing after the mocks are declared.

import Page from '@/pages/apps/[app]/[page]';
import { AppWrapper } from '@/tests/utils';

describe('the page of a frontend plugin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseConfig.mockReturnValue({ data: { FEATURES: ['someapp'] } });
  });

  it('shows the page of the plugin when the backend shows its application', async () => {
    mockQuery.mockReturnValue({ app: 'someapp', page: 'hello' });

    render(<Page />, { wrapper: AppWrapper });

    expect(
      await screen.findByText('hello from the plugin'),
    ).toBeInTheDocument();
  });

  it('shows the locale of the plugin for the resolved language', async () => {
    await act(async () => {
      await i18next.changeLanguage('fr');
    });
    mockQuery.mockReturnValue({ app: 'someapp', page: 'hello' });

    render(<Page />, { wrapper: AppWrapper });

    expect(await screen.findByText('bonjour du plugin')).toBeInTheDocument();

    await act(async () => {
      await i18next.changeLanguage('en');
    });
  });

  it('keeps a plugin translation from replacing the host translation', async () => {
    await act(async () => {
      await i18next.changeLanguage('fr');
    });
    const key = 'hello from the plugin';
    const hostTranslation = i18next.t(key);
    mockQuery.mockReturnValue({ app: 'someapp', page: 'hello' });

    try {
      render(<Page />, { wrapper: AppWrapper });

      expect(await screen.findByText('bonjour du plugin')).toBeInTheDocument();
      expect(i18next.t(key)).toBe(hostTranslation);
    } finally {
      await act(async () => {
        await i18next.changeLanguage('en');
      });
    }
  });

  it('shows the locale of the plugin when the language changes after the page loaded', async () => {
    mockQuery.mockReturnValue({ app: 'someapp', page: 'hello' });

    render(<Page />, { wrapper: AppWrapper });
    expect(
      await screen.findByText('hello from the plugin'),
    ).toBeInTheDocument();

    await act(async () => {
      await i18next.changeLanguage('fr');
    });

    expect(await screen.findByText('bonjour du plugin')).toBeInTheDocument();

    await act(async () => {
      await i18next.changeLanguage('en');
    });
  });

  it('falls back to the base language of a regional one', async () => {
    await act(async () => {
      await i18next.changeLanguage('fr-fr');
    });
    mockQuery.mockReturnValue({ app: 'someapp', page: 'hello' });

    render(<Page />, { wrapper: AppWrapper });

    expect(await screen.findByText('bonjour du plugin')).toBeInTheDocument();

    await act(async () => {
      await i18next.changeLanguage('en');
    });
  });

  it.each([
    [{ app: 'other', page: 'hello' }, ['someapp']],
    [{ app: 'someapp', page: 'other' }, ['someapp']],
    [{ app: 'someapp', page: 'hello' }, []],
  ])(
    'shows the 404 page for an unknown plugin or page, or without the application (%o)',
    async (query, features) => {
      mockQuery.mockReturnValue(query);
      mockUseConfig.mockReturnValue({ data: { FEATURES: features } });

      render(<Page />, { wrapper: AppWrapper });

      expect(await screen.findByText('page not found')).toBeInTheDocument();
      expect(
        screen.queryByText('hello from the plugin'),
      ).not.toBeInTheDocument();
    },
  );
});
