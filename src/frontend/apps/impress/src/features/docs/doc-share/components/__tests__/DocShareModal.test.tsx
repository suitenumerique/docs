import { render, screen } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Doc, LinkReach, LinkRole, Role } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

import { DocShareModal } from '../DocShareModal';

vi.mock('@/features/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/auth')>();

  return {
    ...actual,
    useAuth: () => ({ authenticated: true }),
  };
});

const makeDoc = (accesses_create: boolean) =>
  ({
    id: 'doc-id',
    title: 'Doc',
    depth: 1,
    nb_accesses_direct: 1,
    nb_accesses_ancestors: 1,
    link_reach: LinkReach.RESTRICTED,
    link_role: LinkRole.READER,
    computed_link_reach: LinkReach.RESTRICTED,
    computed_link_role: LinkRole.READER,
    ancestors_link_reach: LinkReach.RESTRICTED,
    user_role: Role.ADMIN,
    abilities: {
      accesses_create,
      accesses_manage: true,
      accesses_view: true,
      link_configuration: true,
      link_select_options: {
        restricted: null,
        authenticated: [LinkRole.READER, LinkRole.EDITOR],
        public: [LinkRole.READER, LinkRole.EDITOR],
      },
    },
  }) as unknown as Doc;

describe('DocShareModal', () => {
  beforeEach(() => {
    fetchMock.mockGlobal();
    fetchMock.get('http://test.jest/api/v1.0/config/', {});
    fetchMock.get(/\/documents\/doc-id\/accesses\//, []);
    fetchMock.get(/\/documents\/doc-id\/(invitations|ask-for-access)\//, {
      count: 0,
      next: null,
      previous: null,
      results: [],
    });
  });

  afterEach(() => {
    fetchMock.removeRoutes();
    fetchMock.clearHistory();
    fetchMock.unmockGlobal();
  });

  // The backend only adds people to a root: a sub-document seen as the root
  // of its tree, managed through a legacy access, gets no invite field
  [true, false].forEach((accessesCreate) => {
    it(`${accessesCreate ? 'offers' : 'does not offer'} to invite people when accesses_create is ${accessesCreate}`, async () => {
      render(
        <DocShareModal doc={makeDoc(accessesCreate)} onClose={() => {}} />,
        { wrapper: AppWrapper },
      );

      expect(
        await screen.findByRole('dialog', { name: 'Share the document' }),
      ).toBeInTheDocument();

      const input = screen.queryByPlaceholderText('Type a name or email');
      if (accessesCreate) {
        expect(input).toBeInTheDocument();
      } else {
        expect(input).not.toBeInTheDocument();
      }
    });
  });
});
