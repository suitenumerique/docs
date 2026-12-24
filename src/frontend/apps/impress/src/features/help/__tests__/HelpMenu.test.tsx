import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { HelpMenu } from '../components/HelpMenu';

const mockConfig = (config: Record<string, unknown>) =>
  fetchMock.get('http://test.jest/api/v1.0/config/', config);

describe('HelpMenu', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    vi.restoreAllMocks();
    // `useConfig` starts from the config kept in the local storage
    localStorage.clear();
  });

  test('shows the version of Docs with a link to the repository', async () => {
    mockConfig({
      RELEASE_VERSION: '6.0.3',
      FRONTEND_REPOSITORY_URL: 'https://git.example.org/fork/docs',
    });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const user = userEvent.setup();

    render(<HelpMenu />, { wrapper: AppWrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Open help menu' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: /LaSuite Docs v6\.0\.3/ }),
    );

    expect(open).toHaveBeenCalledWith(
      'https://git.example.org/fork/docs',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('shows the version alone, without a link nor a separator', async () => {
    mockConfig({ RELEASE_VERSION: '6.0.3', FRONTEND_REPOSITORY_URL: '' });
    const user = userEvent.setup();

    render(<HelpMenu />, { wrapper: AppWrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Open help menu' }),
    );

    const versionItem = await screen.findByRole('menuitem');
    expect(versionItem).toHaveAccessibleName('LaSuite Docs v6.0.3');
    expect(versionItem).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });

  test('keeps the other entries above the version', async () => {
    mockConfig({
      RELEASE_VERSION: '6.0.3',
      theme_customization: { onboarding: { enabled: true } },
    });
    const user = userEvent.setup();

    render(<HelpMenu />, { wrapper: AppWrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Open help menu' }),
    );

    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAccessibleName('Onboarding');
    expect(items[1]).toHaveAccessibleName(/LaSuite Docs v6\.0\.3/);
    expect(screen.getByRole('separator')).toBeInTheDocument();
  });

  test('hides the version when the backend does not know it', async () => {
    mockConfig({
      RELEASE_VERSION: 'NA',
      theme_customization: { onboarding: { enabled: true } },
    });
    const user = userEvent.setup();

    render(<HelpMenu />, { wrapper: AppWrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Open help menu' }),
    );

    expect(
      await screen.findByRole('menuitem', { name: 'Onboarding' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: /LaSuite Docs/ }),
    ).not.toBeInTheDocument();
  });

  test('is not rendered when it has no entry', () => {
    const config = { RELEASE_VERSION: 'NA' };
    mockConfig(config);
    // Known from the first render, else the menu is missing only because the
    // config is still loading
    localStorage.setItem('docs_config', JSON.stringify(config));

    render(<HelpMenu />, { wrapper: AppWrapper });

    expect(
      screen.queryByRole('button', { name: 'Open help menu' }),
    ).not.toBeInTheDocument();
  });
});
