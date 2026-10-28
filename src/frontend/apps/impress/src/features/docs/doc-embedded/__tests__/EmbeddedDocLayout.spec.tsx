import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_QUERY_RETRY } from '@/core';
import { AppWrapper } from '@/tests/utils';

const mockUseDoc = vi.fn();
const mockSetCurrentDoc = vi.fn();
const mockUseDocStore = vi.fn();
vi.mock('@/docs/doc-management', () => ({
  KEY_DOC: 'doc',
  useDoc: (...args: unknown[]) => mockUseDoc(...args),
  useDocStore: () => mockUseDocStore(),
  useTrans: () => ({ untitledDocument: 'Untitled document' }),
}));

const mockGetDocChildren = vi.fn();
const mockSubPageToTree = vi.fn();
vi.mock('@/docs/doc-tree', () => ({
  getDocChildren: (...args: unknown[]) => mockGetDocChildren(...args),
  subPageToTree: (...args: unknown[]) => mockSubPageToTree(...args),
}));

vi.mock('@/docs/doc-tree/components/DocTree', () => ({
  DocTree: ({ currentDoc }: { currentDoc: { id: string } }) => (
    <div data-testid="doc-tree">tree for {currentDoc.id}</div>
  ),
}));

vi.mock('@/docs/doc-editor/components/DocEditor', () => ({
  DocEditor: ({ doc }: { doc: { id: string } }) => (
    <div data-testid="doc-editor">editor for {doc.id}</div>
  ),
}));

const mockSetIsSkeletonVisible = vi.fn();
vi.mock('@/features/skeletons', () => ({
  DocEditorSkeleton: () => <div data-testid="doc-editor-skeleton" />,
  useSkeletonStore: () => ({
    isSkeletonVisible: false,
    setIsSkeletonVisible: mockSetIsSkeletonVisible,
  }),
}));

let treeProviderProps: {
  initialNodeId: string;
  onLoadChildren: (docId: string, page: number) => Promise<unknown>;
};
vi.mock('@gouvfr-lasuite/ui-components', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TreeProvider: (props: typeof treeProviderProps & { children: ReactNode }) => {
    treeProviderProps = props;
    return <>{props.children}</>;
  },
}));

vi.mock('next/head', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="head">{children}</div>
  ),
}));

const mockIsFramed = vi.fn();
vi.mock('../utils/frame', () => ({ isFramed: () => mockIsFramed() }));

const mockUseFrameResize = vi.fn();
vi.mock('../hooks/useFrameResize', () => ({
  useFrameResize: (...args: unknown[]) => mockUseFrameResize(...args),
}));

const mockReplace = vi.fn();
vi.mock('next/router', () => ({
  useRouter: () => ({ replace: mockReplace, asPath: '/docs/doc-1/' }),
}));

// Importing after the mocks are declared.

import { EmbeddedDocLayout } from '../components/EmbeddedDocLayout';

describe('<EmbeddedDocLayout />', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsFramed.mockReturnValue(false);
    mockUseDocStore.mockReturnValue({
      currentDoc: undefined,
      setCurrentDoc: mockSetCurrentDoc,
    });
  });

  it('shows a loader while the document is loading', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      error: undefined,
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.queryByTestId('doc-editor')).not.toBeInTheDocument();
    expect(mockSetIsSkeletonVisible).toHaveBeenCalledWith(true);
    expect(mockSetIsSkeletonVisible).not.toHaveBeenCalledWith(false);
  });

  it('renders the editor and the scoped tree once the document loads', async () => {
    mockUseDoc.mockReturnValue({
      data: { id: 'doc-1', title: 'My document' },
      isError: false,
      isFetching: false,
      error: undefined,
    });
    mockUseDocStore.mockReturnValue({
      currentDoc: { id: 'doc-1', title: 'My document' },
      setCurrentDoc: mockSetCurrentDoc,
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    await waitFor(() => {
      expect(screen.getByTestId('doc-editor')).toBeInTheDocument();
    });
    expect(screen.getByText('editor for doc-1')).toBeInTheDocument();
    expect(
      screen.getByRole('main', { name: 'Main content' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('doc-tree')).toBeInTheDocument();
    expect(mockSetCurrentDoc).toHaveBeenCalledWith({
      id: 'doc-1',
      title: 'My document',
    });
  });

  it('renders the access-denied state (no Home/share chrome) on a 403', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: { status: 403 },
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.getByText('Access denied')).toBeInTheDocument();
    expect(screen.queryByTestId('doc-editor')).not.toBeInTheDocument();
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockSetIsSkeletonVisible).toHaveBeenLastCalledWith(false);
    expect(mockSetIsSkeletonVisible).not.toHaveBeenCalledWith(true);
  });

  it('keeps loading, without redirecting, on an error with no status', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: new Error('network'),
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.queryByText('Access denied')).not.toBeInTheDocument();
    expect(screen.queryByTestId('doc-editor')).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('redirects to the generic 500 page on a non-403 error', async () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: { status: 500 },
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/500?from=%2Fdocs%2Fdoc-1%2F');
    });
    expect(screen.queryByText('Access denied')).not.toBeInTheDocument();
  });

  it('does not show a document that is being refetched', () => {
    mockUseDoc.mockReturnValue({
      data: { id: 'doc-1', title: 'My document' },
      isError: false,
      isFetching: true,
      error: undefined,
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.queryByTestId('doc-editor')).not.toBeInTheDocument();
    expect(mockSetCurrentDoc).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'doc-1' }),
    );
  });

  it('forgets the current document and the skeleton when it is left', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      error: undefined,
    });

    const { unmount } = render(<EmbeddedDocLayout documentId="doc-1" />, {
      wrapper: AppWrapper,
    });
    unmount();

    expect(mockSetCurrentDoc).toHaveBeenLastCalledWith(undefined);
    expect(mockSetIsSkeletonVisible).toHaveBeenLastCalledWith(false);
  });

  it.each([
    ['a title', 'My document', 'My document - Docs'],
    ['no title', null, 'Untitled document - Docs'],
  ])(
    'gives the page the title of the document, with %s',
    async (_, title, expected) => {
      mockUseDoc.mockReturnValue({
        data: { id: 'doc-1', title },
        isError: false,
        isFetching: false,
        error: undefined,
      });

      render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });
      await screen.findByTestId('doc-editor');

      expect(
        document.querySelector('meta[property="og:title"]'),
      ).toHaveAttribute('content', expected);
    },
  );

  it('shows the tree only once the current document is the embedded one', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: false,
      isFetching: true,
      error: undefined,
    });
    mockUseDocStore.mockReturnValue({
      currentDoc: { id: 'another-doc' },
      setCurrentDoc: mockSetCurrentDoc,
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.getByText('Loading document tree…')).toBeInTheDocument();
    expect(screen.queryByTestId('doc-tree')).not.toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'Document tree' }),
    ).toBeInTheDocument();
  });

  it('loads the sub-documents of the tree page by page', async () => {
    mockUseDoc.mockReturnValue({ data: undefined, isFetching: true });
    mockGetDocChildren.mockResolvedValue({
      results: [{ id: 'child' }],
      next: 'https://docs/next',
      count: 12,
    });
    mockSubPageToTree.mockReturnValue(['node']);

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(treeProviderProps.initialNodeId).toBe('doc-1');
    expect(await treeProviderProps.onLoadChildren('doc-1', 2)).toEqual({
      children: ['node'],
      pagination: { currentPage: 2, hasMore: true, totalCount: 12 },
    });
    expect(mockGetDocChildren).toHaveBeenCalledWith({
      docId: 'doc-1',
      page: 2,
    });
    expect(mockSubPageToTree).toHaveBeenCalledWith([{ id: 'child' }]);

    mockGetDocChildren.mockResolvedValue({ results: [], next: null, count: 0 });
    expect(await treeProviderProps.onLoadChildren('doc-1', 1)).toMatchObject({
      pagination: { hasMore: false },
    });
  });

  it('follows the frame: resizes it only when shown in one', () => {
    mockUseDoc.mockReturnValue({ data: undefined, isFetching: true });

    const { unmount } = render(<EmbeddedDocLayout documentId="doc-1" />, {
      wrapper: AppWrapper,
    });
    expect(mockUseFrameResize).toHaveBeenLastCalledWith(
      expect.anything(),
      false,
    );
    unmount();

    mockIsFramed.mockReturnValue(true);
    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });
    expect(mockUseFrameResize).toHaveBeenLastCalledWith(
      expect.anything(),
      true,
    );
  });

  it('does not retry a document the session cannot read, and retries a failure a few times', () => {
    mockUseDoc.mockReturnValue({ data: undefined, isFetching: true });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    const [params, options] = mockUseDoc.mock.calls[0] as [
      { id: string },
      { retry: (count: number, error: { status: number }) => boolean },
    ];
    expect(params).toEqual({ id: 'doc-1' });
    for (const status of [401, 403, 404]) {
      expect(options.retry(0, { status })).toBe(false);
    }
    expect(options.retry(0, { status: 500 })).toBe(true);
    expect(options.retry(DEFAULT_QUERY_RETRY, { status: 500 })).toBe(false);
  });

  it('keeps loading when the query failed with no error to read', () => {
    mockUseDoc.mockReturnValue({
      data: undefined,
      isError: true,
      isFetching: false,
      error: undefined,
    });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(screen.queryByTestId('doc-editor')).not.toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('caches the document under its own key', () => {
    mockUseDoc.mockReturnValue({ data: undefined, isFetching: true });

    render(<EmbeddedDocLayout documentId="doc-1" />, { wrapper: AppWrapper });

    expect(mockUseDoc.mock.calls[0][1]).toMatchObject({
      queryKey: ['doc', { id: 'doc-1' }],
    });
  });
});
