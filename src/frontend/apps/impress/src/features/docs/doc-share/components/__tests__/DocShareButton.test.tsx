import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { DocShareButton } from '../DocShareButton';

vi.mock('@/features/auth', () => ({
  useAuth: () => ({ authenticated: true }),
}));

const copyDocLinkMock = vi.fn();
vi.mock('@/docs/doc-management/hooks/useCopyDocLink', () => ({
  useCopyDocLink: () => copyDocLinkMock,
}));

vi.mock('../../api', () => ({
  KEY_LIST_DOC_ACCESSES: 'doc-accesses',
  useDocAccesses: () => ({ data: [] }),
}));

const createDoc = (accessesView: boolean) =>
  ({
    id: 'doc-id',
    deleted_at: null,
    abilities: { accesses_view: accessesView },
  }) as never;

describe('<DocShareButton />', () => {
  test('non-members see Copy link and no modal opens', async () => {
    render(<DocShareButton doc={createDoc(false)} />, {
      wrapper: AppWrapper,
    });
    const button = screen.getByRole('button', { name: 'Copy link' });
    expect(
      screen.queryByRole('button', { name: 'Share' }),
    ).not.toBeInTheDocument();
    await userEvent.click(button);
    expect(copyDocLinkMock).toHaveBeenCalled();
  });

  test('members keep Share', () => {
    render(<DocShareButton doc={createDoc(true)} />, {
      wrapper: AppWrapper,
    });
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Copy link' }),
    ).not.toBeInTheDocument();
  });
});
