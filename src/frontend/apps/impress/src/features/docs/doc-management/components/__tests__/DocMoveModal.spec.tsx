import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fetchMock from 'fetch-mock';
import { PropsWithChildren, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useDocSearchFilterStore } from '@/docs/doc-search/stores/useDocSearchFilterStore';
import { useTreeContextOrNull } from '@/docs/doc-tree/utils';
import { AppWrapper } from '@/tests/utils';

import { Doc, Role } from '../../types';
import { DocMoveModal } from '../DocMoveModal';

vi.mock('next/router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    pathname: '/',
  }),
}));

vi.mock('@/features/auth', async () => ({
  ...(await vi.importActual('@/features/auth')),
  useAuth: () => ({ authenticated: true }),
}));

const API_URL = 'http://test.jest/api/v1.0';
const SEARCH_URL = `${API_URL}/documents/search/`;
const TREE_URL = `${API_URL}/documents/moved/tree/`;

const createDoc = (overrides: Partial<Doc>) =>
  ({
    title: '',
    created_at: '',
    updated_at: '',
    // The search endpoint returns the treebeard path; the move dialog reads it
    // to tell a descendant from a sibling.
    path: '0001',
    nb_accesses_direct: 1,
    abilities: { move: true, move_to_another_tree: false },
    ...overrides,
  }) as Doc;

const rootDoc = createDoc({ id: 'root', title: 'Root', path: '0001' });
// May only move in its tree.
const movedDoc = createDoc({ id: 'moved', path: '0001.0001' });
const ownedDoc = createDoc({
  id: 'moved',
  path: '0001.0001',
  abilities: { move: true, move_to_another_tree: true } as Doc['abilities'],
});
const allowedTarget = createDoc({
  id: 'allowed',
  title: 'Allowed target',
  path: '0001.0002',
});
const forbiddenTarget = createDoc({
  id: 'forbidden',
  title: 'Forbidden target',
  path: '0001.0003',
  abilities: { move: false } as Doc['abilities'],
});

// The tree of a document page, opened on `rootDoc`.
const TreeRoot = ({ children }: PropsWithChildren) => {
  const treeContext = useTreeContextOrNull<Doc>();

  useEffect(() => {
    treeContext?.setRoot(rootDoc);
  }, [treeContext]);

  return treeContext?.root ? children : null;
};

const DocPageWrapper = ({ children }: PropsWithChildren) => (
  <AppWrapper>
    <TreeRoot>{children}</TreeRoot>
  </AppWrapper>
);

const searchUrls = () =>
  fetchMock.callHistory
    .calls()
    .filter((call) => call.url.startsWith(SEARCH_URL))
    .map((call) => new URL(call.url));

const expectSearchesIn = (documentId: string | null) => {
  expect(searchUrls()).not.toHaveLength(0);
  for (const url of searchUrls()) {
    expect(url.searchParams.get('document')).toBe(documentId);
  }
};

describe('<DocMoveModal />', () => {
  beforeEach(() => {
    // cmdk relies on browser APIs jsdom doesn't implement.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {
          // noop
        }
        unobserve() {
          // noop
        }
        disconnect() {
          // noop
        }
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
    // The toasts animate, jsdom doesn't implement it.
    Element.prototype.animate = vi.fn();
    useDocSearchFilterStore.setState({ filter: 'all' });
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    fetchMock.get(`begin:${SEARCH_URL}`, {
      count: 2,
      next: null,
      previous: null,
      results: [allowedTarget, forbiddenTarget],
    });
    fetchMock.get(TREE_URL, rootDoc);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('searches every document with the right to leave the tree', async () => {
    // The filter of the search modal doesn't apply.
    useDocSearchFilterStore.setState({ filter: 'current' });

    render(<DocMoveModal doc={ownedDoc} isOpen onClose={vi.fn()} />, {
      wrapper: DocPageWrapper,
    });

    expect(await screen.findByText('Allowed target')).toBeInTheDocument();
    expectSearchesIn(null);
    expect(fetchMock.callHistory.called(TREE_URL)).toBe(false);
    expect(useDocSearchFilterStore.getState().filter).toBe('current');
  });

  test('searches the tree of the document page without the right to leave it', async () => {
    render(<DocMoveModal doc={movedDoc} isOpen onClose={vi.fn()} />, {
      wrapper: DocPageWrapper,
    });

    expect(await screen.findByText('Allowed target')).toBeInTheDocument();
    expectSearchesIn('root');
    expect(fetchMock.callHistory.called(TREE_URL)).toBe(false);
  });

  test('fetches the tree of the document out of a document page', async () => {
    render(<DocMoveModal doc={movedDoc} isOpen onClose={vi.fn()} />, {
      wrapper: AppWrapper,
    });

    expect(await screen.findByText('Allowed target')).toBeInTheDocument();
    expect(fetchMock.callHistory.called(TREE_URL)).toBe(true);
    expectSearchesIn('root');
  });

  test('does not offer the document or its sub-documents as move targets', async () => {
    // The backend refuses the move to a descendant, so the dialog must not
    // offer one in the first place. A descendant's path starts with its
    // ancestor's, which is what tells the two apart from a sibling.
    const parentDoc = createDoc({
      id: 'parent',
      title: 'Parent',
      path: '0001',
      abilities: { move: true, move_to_another_tree: true } as Doc['abilities'],
    });
    const childDoc = createDoc({
      id: 'child',
      title: 'Sub-document',
      path: '0001.0002',
    });
    const siblingDoc = createDoc({
      id: 'sibling',
      title: 'Sibling',
      path: '0003',
    });

    // Only this test's results: the default mock from beforeEach returns two
    // descendants of the parent below, which the dialog now filters out.
    fetchMock.removeRoutes();
    fetchMock.get(`begin:${SEARCH_URL}`, {
      count: 3,
      next: null,
      previous: null,
      results: [parentDoc, childDoc, siblingDoc],
    });
    fetchMock.get(TREE_URL, rootDoc);

    render(<DocMoveModal doc={parentDoc} isOpen onClose={vi.fn()} />, {
      wrapper: DocPageWrapper,
    });

    expect(await screen.findByText('Sibling')).toBeInTheDocument();
    expect(screen.queryByText('Sub-document')).not.toBeInTheDocument();
  });

  test('keeps the document itself out when the cached path is stale', async () => {
    // The prop and the search result are cached separately: the same document
    // can come back with an older path, which the prefix test alone would let
    // through. The id must still exclude it.
    const current = createDoc({
      id: 'doc',
      title: 'Current',
      path: '0001',
      abilities: { move: true, move_to_another_tree: true } as Doc['abilities'],
    });
    const staleCopy = createDoc({
      id: 'doc',
      title: 'Stale copy of the same doc',
      path: '9999',
    });
    const siblingDoc = createDoc({
      id: 'sibling',
      title: 'Sibling',
      path: '0003',
    });

    fetchMock.removeRoutes();
    fetchMock.get(`begin:${SEARCH_URL}`, {
      count: 2,
      next: null,
      previous: null,
      results: [staleCopy, siblingDoc],
    });
    fetchMock.get(TREE_URL, rootDoc);

    render(<DocMoveModal doc={current} isOpen onClose={vi.fn()} />, {
      wrapper: DocPageWrapper,
    });

    expect(await screen.findByText('Sibling')).toBeInTheDocument();
    expect(
      screen.queryByText('Stale copy of the same doc'),
    ).not.toBeInTheDocument();
  });

  test('requests the administrator role on a target the user cannot move into', async () => {
    fetchMock.get(`begin:${API_URL}/documents/forbidden/ask-for-access/`, {
      count: 0,
      next: null,
      previous: null,
      results: [],
    });
    fetchMock.post(`${API_URL}/documents/forbidden/ask-for-access/`, 201);

    render(<DocMoveModal doc={movedDoc} isOpen onClose={vi.fn()} />, {
      wrapper: DocPageWrapper,
    });

    await userEvent.click(await screen.findByText('Forbidden target'));
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Move the document to the selected location',
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Request access' }),
    );

    const request = fetchMock.callHistory.lastCall(
      `${API_URL}/documents/forbidden/ask-for-access/`,
      { method: 'POST' },
    );
    expect(JSON.parse(request?.options.body as string)).toEqual({
      role: Role.ADMIN,
    });
    expect(
      fetchMock.callHistory.called(`begin:${API_URL}/documents/moved/move/`),
    ).toBe(false);
  });
});
