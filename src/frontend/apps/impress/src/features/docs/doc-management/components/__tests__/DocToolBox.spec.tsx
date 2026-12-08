import {
  TreeView,
  TreeViewDataType,
  TreeViewNodeTypeEnum,
  useTreeContext,
} from '@gouvfr-lasuite/ui-components';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { PropsWithChildren, useEffect, useRef } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { DocSubPageItem } from '@/docs/doc-tree/components/DocSubPageItem';
import { DocTreeRoot } from '@/docs/doc-tree/components/DocTreeRoot';
import { useTreeContextOrNull } from '@/docs/doc-tree/utils';
import { DocsGridItem } from '@/docs/docs-grid/components/DocsGridItem';
import { useResponsiveStore } from '@/stores';
import { AppWrapper } from '@/tests/utils';

import { Doc, LinkReach, Role } from '../../types';
import { DocToolBox } from '../DocToolBox';

const { searchParams, push } = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useSearchParams: () => searchParams }));

vi.mock('next/router', () => ({
  useRouter: () => ({
    push,
    query: { id: 'root' },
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

const duplicateDocMock = vi.fn();
vi.mock('@/docs/doc-management/components/ConfirmationDuplicateModal', () => ({
  useDuplicatedDoc: () => ({
    mutate: duplicateDocMock,
    isPending: false,
  }),
  ConfirmationDuplicateModal: ({
    doc,
    onClose,
  }: {
    doc: Doc;
    onClose: () => void;
  }) => (
    <button data-testid="confirmation-duplicate-modal" onClick={onClose}>
      Close duplicate for {doc.title}
    </button>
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
  updated_at: '2026-01-01T00:00:00Z',
  user_role: Role.OWNER,
  abilities: {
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

const rightClick = (element: HTMLElement, clientX = 64) =>
  fireEvent.contextMenu(element, { button: 2, clientX, clientY: 72 });

const getContextMenu = () =>
  screen.findByRole('menu', { name: 'Context menu' });

describe('context menu in the document grid', () => {
  const first = createDoc({ id: 'first', title: 'First' });
  const second = createDoc({
    id: 'second',
    title: 'Second',
    abilities: { ...first.abilities, duplicate: false },
  });

  test('matches the button menu and updates the actions when the target or permissions change', async () => {
    const { rerender } = render(
      <>
        <DocsGridItem doc={first} />
        <DocsGridItem doc={second} />
      </>,
      { wrapper: AppWrapper },
    );
    const firstRow = screen.getByRole('listitem', {
      name: 'Open document: First',
    });
    const secondRow = screen.getByRole('listitem', {
      name: 'Open document: Second',
    });
    const labels = (menu: HTMLElement) =>
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent);

    await userEvent.click(
      within(firstRow).getByRole('button', { name: /document options/i }),
    );
    const buttonMenu = await screen.findByRole('menu');
    const expected = labels(buttonMenu);
    expect(rightClick(firstRow)).toBe(false);
    expect(labels(await getContextMenu())).toEqual(expected);
    expect(buttonMenu).not.toBeInTheDocument();

    expect(rightClick(firstRow, 120)).toBe(false);
    expect(await getContextMenu()).toBeInTheDocument();
    expect(rightClick(secondRow)).toBe(false);
    expect(
      within(await getContextMenu()).queryByRole('menuitem', {
        name: 'Duplicate',
      }),
    ).not.toBeInTheDocument();

    rerender(
      <>
        <DocsGridItem doc={first} />
        <DocsGridItem
          doc={{
            ...second,
            abilities: { ...second.abilities, duplicate: true },
          }}
        />
      </>,
    );
    expect(
      within(await getContextMenu()).getByRole('menuitem', {
        name: 'Duplicate',
      }),
    ).toBeInTheDocument();
    rerender(<DocsGridItem doc={first} />);
    await waitFor(() =>
      expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument(),
    );
  });

  test('keeps the native menu during drag and on Trash rows without Restore', async () => {
    const { rerender } = render(<DocsGridItem doc={second} dragMode />, {
      wrapper: AppWrapper,
    });
    expect(rightClick(screen.getByRole('listitem'))).toBe(true);
    expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument();

    searchParams.set('target', 'trashbin');
    try {
      rerender(<DocsGridItem doc={second} />);
      expect(rightClick(screen.getByRole('listitem'))).toBe(true);
      rerender(
        <DocsGridItem
          doc={{ ...second, abilities: { ...second.abilities, restore: true } }}
        />,
      );
      expect(rightClick(screen.getByRole('listitem'))).toBe(false);
      const menu = await getContextMenu();
      expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
      expect(
        within(menu).getByRole('menuitem', { name: 'Restore' }),
      ).toBeInTheDocument();
    } finally {
      searchParams.delete('target');
    }
  });
});

const rootDoc = createDoc({ id: 'root', title: 'Root document' });
const childDoc = createDoc({
  id: 'child',
  title: 'Nested document',
  numchild: 2,
});
const treeDocs: TreeViewDataType<Doc>[] = [
  {
    id: 'heading',
    nodeType: TreeViewNodeTypeEnum.TITLE,
    headerTitle: 'Tree heading',
  },
  { ...createDoc({ id: 'parent' }), childrenCount: 1, children: [childDoc] },
];
const initialOpenState = { parent: true };

function SidebarFixture() {
  const tree = useTreeContext<Doc | null>();
  const rootItemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tree && !tree.root) {
      tree.setRoot(rootDoc);
      tree.treeData.resetTree(treeDocs);
      tree.treeData.setSelectedNode(rootDoc);
    }
  }, [tree]);

  if (!tree?.root) {
    return null;
  }
  return (
    <>
      <button>Outside the tree</button>
      <DocTreeRoot
        currentDoc={rootDoc}
        rootItemRef={rootItemRef}
        treeContext={tree}
      />
      <TreeView
        rootNodeId={rootDoc.id}
        selectedNodeId={rootDoc.id}
        initialOpenState={initialOpenState}
        renderNode={DocSubPageItem}
      />
    </>
  );
}

describe('context menu in the sidebar', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useResponsiveStore.setState({ isMobile: false });
    push.mockClear();
  });

  afterEach(() => vi.unstubAllGlobals());

  test('opens on root and nested documents without changing navigation or selection', async () => {
    render(<SidebarFixture />, { wrapper: AppWrapper });
    const root = await screen.findByTestId('doc-tree-root-item');
    const nested = await screen.findByTestId('doc-sub-page-item-child');
    expect(rightClick(screen.getByText('Tree heading'))).toBe(true);
    expect(
      within(nested).queryByRole('button', { name: /document options/ }),
    ).not.toBeInTheDocument();

    rightClick(root);
    expect(
      within(await getContextMenu()).getByRole('menuitem', { name: 'Present' }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(root).toHaveFocus());

    rightClick(nested);
    expect(
      within(await getContextMenu()).queryByRole('menuitem', {
        name: 'Present',
      }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Outside the tree'));
    await waitFor(() =>
      expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument(),
    );
    expect(root).toHaveAttribute('aria-selected', 'true');
    expect(push).not.toHaveBeenCalled();
  });

  test('opens the document menu for a browser contextmenu event on the focused subpage row', async () => {
    render(<SidebarFixture />, { wrapper: AppWrapper });
    const nested = await screen.findByTestId('doc-sub-page-item-child');
    const row = nested.closest<HTMLElement>('.c__tree-view--row');
    if (!row) {
      throw new Error('Expected the subpage tree row');
    }
    row.focus();

    // Browsers dispatch contextmenu on the focused row for Shift+F10.
    expect(
      fireEvent.contextMenu(row, { button: 0, clientX: 64, clientY: 72 }),
    ).toBe(false);
    expect(
      within(await getContextMenu()).getByRole('menuitem', {
        name: 'Duplicate',
      }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(row).toHaveFocus());
  });

  test('keeps a subpage toolbox mounted until its context-menu dialog closes', async () => {
    isFeatureFlagActivatedMock.mockReturnValue(true);
    useConfigMock.mockReturnValue({
      data: { DUPLICATE_CHILDREN_FEATURE_ENABLED: true },
    });
    render(<SidebarFixture />, { wrapper: AppWrapper });
    const nested = await screen.findByTestId('doc-sub-page-item-child');
    rightClick(nested);
    await userEvent.click(
      within(await getContextMenu()).getByRole('menuitem', {
        name: 'Duplicate',
      }),
    );
    fireEvent.mouseLeave(nested);
    expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument();

    const close = await screen.findByRole('button', {
      name: 'Close duplicate for Nested document',
    });
    await userEvent.click(close);
    await waitFor(() =>
      expect(nested.closest('.c__tree-view--row')).toHaveFocus(),
    );
  });
});
