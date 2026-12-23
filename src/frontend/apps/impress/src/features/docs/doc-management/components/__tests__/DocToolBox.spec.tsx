import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PropsWithChildren, useEffect } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { useTreeContextOrNull } from '@/docs/doc-tree/utils';
import { AppWrapper } from '@/tests/utils';

import { Doc, LinkReach, Role } from '../../types';
import { DocToolBox } from '../DocToolBox';

vi.mock('next/router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    pathname: '/',
  }),
}));

vi.mock('@/features/auth', () => ({
  useAuth: () => ({ authenticated: true }),
}));

const isFeatureFlagActivatedMock = vi.fn();
vi.mock('@/libs/Analytics', () => ({
  useAnalytics: () => ({
    isFeatureFlagActivated: isFeatureFlagActivatedMock,
    trackEvent: vi.fn(),
  }),
}));

const useConfigMock = vi.fn();
vi.mock('@/core/config/api', () => ({
  useConfig: () => useConfigMock(),
}));

const createAccessRequestMock = vi.fn();
const docAccessRequestsMock = vi.fn(
  (): { data: { results: { id: string }[] } } => ({
    data: { results: [] },
  }),
);
vi.mock('@/docs/doc-share/api/useDocAccessRequest', () => ({
  useCreateDocAccessRequest: () => ({ mutate: createAccessRequestMock }),
  useDocAccessRequests: () => docAccessRequestsMock(),
}));

const duplicateDocMock = vi.fn();
vi.mock('@/docs/doc-management/components/ConfirmationDuplicateModal', () => ({
  useDuplicatedDoc: () => ({
    mutate: duplicateDocMock,
    isPending: false,
  }),
  ConfirmationDuplicateModal: () => (
    <div data-testid="confirmation-duplicate-modal" />
  ),
}));

const createDoc = (overrides: Partial<Doc> = {}): Doc => ({
  id: 'doc-id',
  title: 'My document',
  created_at: '',
  creator: '',
  deleted_at: null,
  depth: 1,
  path: '0001',
  is_favorite: false,
  link_reach: LinkReach.RESTRICTED,
  computed_link_reach: LinkReach.RESTRICTED,
  ancestors_link_reach: LinkReach.RESTRICTED,
  nb_accesses_direct: 0,
  nb_accesses_ancestors: 0,
  numchild: 0,
  updated_at: '',
  user_role: Role.OWNER,
  abilities: {
    accesses_create: false,
    accesses_manage: false,
    accesses_view: false,
    ai_proxy: false,
    ai_transform: false,
    ai_translate: false,
    attachment_upload: false,
    children_create: false,
    children_list: false,
    collaboration_auth: false,
    comment: false,
    content_patch: false,
    content_retrieve: false,
    destroy: false,
    duplicate: true,
    favorite: false,
    formatted_content: false,
    invite_owner: false,
    leave: false,
    link_configuration: false,
    link_select_options: {},
    media_auth: false,
    mention: false,
    move: false,
    move_to_another_tree: false,
    partial_update: true,
    restore: false,
    retrieve: false,
    search: false,
    update: false,
    versions_list: false,
  },
  ...overrides,
});

const openDuplicateOption = async () => {
  const trigger = screen.getByRole('button', {
    name: /Open the document options/i,
  });
  await userEvent.click(trigger);

  const duplicateOption = await screen.findByRole('menuitem', {
    name: 'Duplicate',
  });
  await userEvent.click(duplicateOption);
};

describe('<DocToolBox /> - duplicate with children', () => {
  test('opens the confirmation modal when the posthog flag and the backend setting are both active and the doc has children', async () => {
    isFeatureFlagActivatedMock.mockReturnValue(true);
    useConfigMock.mockReturnValue({
      data: { DUPLICATE_CHILDREN_FEATURE_ENABLED: true },
    });
    const doc = createDoc({ numchild: 3 });

    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });

    await openDuplicateOption();

    await waitFor(() => {
      expect(
        screen.getByTestId('confirmation-duplicate-modal'),
      ).toBeInTheDocument();
    });
    expect(duplicateDocMock).not.toHaveBeenCalled();
  });

  test('duplicates directly when the posthog flag is inactive, even if the backend setting is active and the doc has children', async () => {
    isFeatureFlagActivatedMock.mockReturnValue(false);
    useConfigMock.mockReturnValue({
      data: { DUPLICATE_CHILDREN_FEATURE_ENABLED: true },
    });
    const doc = createDoc({ numchild: 3 });

    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });

    await openDuplicateOption();

    await waitFor(() => {
      expect(duplicateDocMock).toHaveBeenCalledWith({
        docId: doc.id,
        canSave: doc.abilities.partial_update,
        with_descendants: false,
      });
    });
    expect(
      screen.queryByTestId('confirmation-duplicate-modal'),
    ).not.toBeInTheDocument();
  });

  test('duplicates directly when the backend setting is inactive, even if the posthog flag is active and the doc has children', async () => {
    isFeatureFlagActivatedMock.mockReturnValue(true);
    useConfigMock.mockReturnValue({
      data: { DUPLICATE_CHILDREN_FEATURE_ENABLED: false },
    });
    const doc = createDoc({ numchild: 3 });

    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });

    await openDuplicateOption();

    await waitFor(() => {
      expect(duplicateDocMock).toHaveBeenCalledWith({
        docId: doc.id,
        canSave: doc.abilities.partial_update,
        with_descendants: false,
      });
    });
    expect(
      screen.queryByTestId('confirmation-duplicate-modal'),
    ).not.toBeInTheDocument();
  });

  test('duplicates directly when both flags are active but the doc has no children', async () => {
    isFeatureFlagActivatedMock.mockReturnValue(true);
    useConfigMock.mockReturnValue({
      data: { DUPLICATE_CHILDREN_FEATURE_ENABLED: true },
    });
    const doc = createDoc({ numchild: 0 });

    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });

    await openDuplicateOption();

    await waitFor(() => {
      expect(duplicateDocMock).toHaveBeenCalledWith({
        docId: doc.id,
        canSave: doc.abilities.partial_update,
        with_descendants: false,
      });
    });
    expect(
      screen.queryByTestId('confirmation-duplicate-modal'),
    ).not.toBeInTheDocument();
  });
});

describe('<DocToolBox /> - move into a doc', () => {
  const findMoveOption = async () => {
    await userEvent.click(
      screen.getByRole('button', { name: /Open the document options/i }),
    );
    await screen.findByRole('menuitem', { name: 'Duplicate' });

    return screen.queryByRole('menuitem', { name: 'Move into a doc' });
  };

  test.each([
    ['shows it for a root doc that may go to another tree', 1, true, true],
    [
      'hides it for a root doc that may not go to another tree',
      1,
      false,
      false,
    ],
    ['shows it for a sub doc that may only move in its tree', 2, false, true],
  ])('%s', async (_, depth, moveToAnotherTree, isShown) => {
    isFeatureFlagActivatedMock.mockReturnValue(false);
    useConfigMock.mockReturnValue({ data: {} });
    const doc = createDoc({ depth });
    doc.abilities.move = true;
    doc.abilities.move_to_another_tree = moveToAnotherTree;

    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });

    const option = await findMoveOption();
    if (isShown) {
      expect(option).toBeInTheDocument();
    } else {
      expect(option).not.toBeInTheDocument();
    }
  });
});

describe('<DocToolBox /> - deleted doc', () => {
  // Leave is only offered on the root of the tree.
  const TreeRoot = ({ doc, children }: PropsWithChildren<{ doc: Doc }>) => {
    const treeContext = useTreeContextOrNull<Doc>();

    useEffect(() => {
      treeContext?.setRoot(doc);
    }, [treeContext, doc]);

    return treeContext?.root ? children : null;
  };

  test.each([
    ['shows', null, true],
    ['hides', '2026-01-01T00:00:00Z', false],
  ])(
    '%s Share and Leave when deleted_at is %s',
    async (_, deletedAt, isShown) => {
      isFeatureFlagActivatedMock.mockReturnValue(false);
      useConfigMock.mockReturnValue({ data: {} });
      const doc = createDoc({ deleted_at: deletedAt });
      doc.abilities.accesses_view = true;

      render(
        <AppWrapper>
          <TreeRoot doc={doc}>
            <DocToolBox doc={doc} isCurrentDoc />
          </TreeRoot>
        </AppWrapper>,
      );

      await userEvent.click(
        await screen.findByRole('button', {
          name: /Open the document options/i,
        }),
      );
      await screen.findByRole('menuitem', { name: 'Copy link' });

      for (const name of ['Share', 'Leave']) {
        const option = screen.queryByRole('menuitem', { name });
        if (isShown) {
          expect(option).toBeInTheDocument();
        } else {
          expect(option).not.toBeInTheDocument();
        }
      }
    },
  );
});

describe('<DocToolBox /> - non-member', () => {
  const openMenu = async (accessesView: boolean) => {
    isFeatureFlagActivatedMock.mockReturnValue(false);
    useConfigMock.mockReturnValue({ data: {} });
    const doc = createDoc();
    doc.abilities.accesses_view = accessesView;
    render(<DocToolBox doc={doc} isCurrentDoc />, { wrapper: AppWrapper });
    await userEvent.click(
      screen.getByRole('button', { name: /Open the document options/i }),
    );
    await screen.findByRole('menuitem', { name: 'Copy link' });
    return doc;
  };

  test('hides Share and offers Request to join', async () => {
    const doc = await openMenu(false);
    expect(
      screen.queryByRole('menuitem', { name: 'Share' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Request to join' }),
    );
    expect(createAccessRequestMock).toHaveBeenCalledWith({
      docId: doc.id,
      role: Role.EDITOR,
    });
  });

  test('disables Request to join when a request is already pending', async () => {
    docAccessRequestsMock.mockReturnValue({
      data: { results: [{ id: 'request-id' }] },
    });
    await openMenu(false);
    createAccessRequestMock.mockClear();
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Request to join' }),
    );
    expect(createAccessRequestMock).not.toHaveBeenCalled();
    docAccessRequestsMock.mockReturnValue({ data: { results: [] } });
  });

  test('keeps Share and no Request to join for members', async () => {
    await openMenu(true);
    expect(screen.getByRole('menuitem', { name: 'Share' })).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'Request to join' }),
    ).not.toBeInTheDocument();
  });
});
