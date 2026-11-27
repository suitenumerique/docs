import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { LinkReach } from '../../doc-management';
import { DocCoreEditor, DocEditor } from '../components/DocEditor';

const mockProvider = vi.hoisted(() => ({ roomname: 'test-doc-id' }));

// Stands for the Y.Doc of the provider: only its `update` event matters here.
const mockYDoc = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    getXmlFragment: () => null,
    on: (_event: string, listener: () => void) => listeners.add(listener),
    off: (_event: string, listener: () => void) => listeners.delete(listener),
    receiveUpdate: () => listeners.forEach((listener) => listener()),
  };
});

// In node, `@sentry/nextjs` loads its server build, whose `ErrorBoundary`
// catches nothing: use the one its browser build re-exports.
vi.mock('@sentry/nextjs', async () => {
  const actual = await vi.importActual<any>('@sentry/nextjs');
  const { ErrorBoundary } = await vi.importActual<any>('@sentry/react');
  return { ...actual, ErrorBoundary };
});

// The error page links to the home page.
vi.mock('next/router', async () => ({
  ...(await vi.importActual('next/router')),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/stores', () => ({
  useResponsiveStore: () => ({ isDesktop: false }),
}));

vi.mock('@/features/skeletons', async () => {
  const actual = await vi.importActual<any>('../../../skeletons');
  return {
    ...actual,
    useSkeletonStore: () => ({
      setIsSkeletonVisible: vi.fn(),
    }),
  };
});

vi.mock('../../doc-management', async () => {
  const actual = await vi.importActual<any>('../../doc-management');
  return {
    ...actual,
    useProviderStore: () => ({
      provider: {
        roomname: mockProvider.roomname,
        doc: mockYDoc,
      },
      isReady: true,
    }),
    getDocLinkReach: (doc: any) => doc.computed_link_reach,
  };
});

vi.mock('../../doc-table-content', () => ({
  TableContent: () => null,
}));

vi.mock('../../doc-header', () => ({
  DocHeader: () => <div>Doc header</div>,
}));

const renderBlockNoteEditor = () => <div data-testid="block-note-editor" />;
const BlockNoteEditorMock = vi.fn(renderBlockNoteEditor);
vi.mock('../components/BlockNoteEditor', () => ({
  BlockNoteEditor: () => BlockNoteEditorMock(),
  BlockNoteReader: () => <div data-testid="block-note-reader" />,
}));

vi.mock('../../../auth', async () => {
  const actual = await vi.importActual<any>('../../../auth');
  return {
    ...actual,
    useAuth: () => ({ authenticated: true }),
  };
});

const TrackEventMock = vi.fn();
vi.mock('../../../../libs', async () => {
  const actual = await vi.importActual<any>('../../../../libs');
  return {
    ...actual,
    useAnalytics: () => ({
      trackEvent: TrackEventMock,
    }),
  };
});

describe('DocEditor', () => {
  test('it checks that trackevent is called with correct parameters', () => {
    const doc = {
      id: 'test-doc-id-1',
      computed_link_reach: LinkReach.PUBLIC,
      deleted_at: null,
      abilities: {
        partial_update: true,
      },
    } as any;

    const { rerender } = render(<DocEditor doc={doc} />, {
      wrapper: AppWrapper,
    });

    expect(TrackEventMock).toHaveBeenCalledWith({
      eventName: 'doc',
      isPublic: true,
      authenticated: true,
    });

    // Rerender with same doc to check that event is not tracked again
    rerender(
      <DocEditor doc={{ ...doc, computed_link_reach: LinkReach.RESTRICTED }} />,
    );

    expect(TrackEventMock).toHaveBeenNthCalledWith(1, {
      eventName: 'doc',
      isPublic: true,
      authenticated: true,
    });

    // Rerender with different doc to check that event is tracked again
    rerender(
      <DocEditor
        doc={{
          ...doc,
          id: 'test-doc-id-2',
          computed_link_reach: LinkReach.RESTRICTED,
        }}
      />,
    );

    expect(TrackEventMock).toHaveBeenNthCalledWith(2, {
      eventName: 'doc',
      isPublic: false,
      authenticated: true,
    });
  });

  describe('when the editor fails to render', () => {
    // The id of the mocked provider's room, so that the editor is rendered
    // rather than the skeleton.
    const getBrokenDoc = (canSeeVersions: boolean) =>
      ({
        id: 'test-doc-id',
        computed_link_reach: LinkReach.RESTRICTED,
        deleted_at: null,
        abilities: {
          partial_update: true,
          versions_list: canSeeVersions,
        },
      }) as any;

    beforeEach(() => {
      // Not `mockImplementationOnce`: React renders a component that threw a
      // second time before handing the error to the boundary.
      BlockNoteEditorMock.mockImplementation(() => {
        throw new Error('The editor failed to render');
      });
    });

    afterEach(() => {
      BlockNoteEditorMock.mockImplementation(renderBlockNoteEditor);
      vi.useRealTimers();
    });

    test('it shows the error in place of the editor and keeps the header', () => {
      render(<DocEditor doc={getBrokenDoc(true)} />, {
        wrapper: AppWrapper,
      });

      expect(screen.getByText('Doc header')).toBeInTheDocument();
      // A section of the document page, not a page of its own.
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: 'An unexpected error occurred.',
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'An unexpected error occurred. Go grab a coffee or try to refresh the page.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: 'Home' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Refresh page' }),
      ).toBeInTheDocument();
    });

    test('it tells a user who cannot see the versions to contact the owner', () => {
      render(<DocEditor doc={getBrokenDoc(false)} />, {
        wrapper: AppWrapper,
      });

      expect(screen.getByText('Doc header')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Please contact the document owner to restore a previous version.',
        ),
      ).toBeInTheDocument();
    });

    test('it renders the editor again once the document has changed', () => {
      vi.useFakeTimers();
      render(<DocEditor doc={getBrokenDoc(true)} />, {
        wrapper: AppWrapper,
      });

      expect(screen.queryByTestId('block-note-editor')).not.toBeInTheDocument();

      // Another user restores a version that renders, and the document keeps
      // changing: the updates that follow must not postpone the new try.
      BlockNoteEditorMock.mockImplementation(renderBlockNoteEditor);
      act(() => {
        mockYDoc.receiveUpdate();
        vi.advanceTimersByTime(600);
        mockYDoc.receiveUpdate();
        vi.advanceTimersByTime(400);
      });

      expect(screen.getByTestId('block-note-editor')).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', {
          name: 'An unexpected error occurred.',
        }),
      ).not.toBeInTheDocument();
      expect(mockYDoc.listeners.size).toBe(0);
    });

    test('it keeps the pending new try when the editor is rendered again', () => {
      vi.useFakeTimers();
      const { rerender } = render(<DocEditor doc={getBrokenDoc(true)} />, {
        wrapper: AppWrapper,
      });

      BlockNoteEditorMock.mockImplementation(renderBlockNoteEditor);
      act(() => {
        mockYDoc.receiveUpdate();
        vi.advanceTimersByTime(500);
      });
      // The document is fetched again, for instance.
      rerender(<DocEditor doc={getBrokenDoc(true)} />);
      act(() => {
        vi.advanceTimersByTime(500);
      });

      expect(screen.getByTestId('block-note-editor')).toBeInTheDocument();
    });

    test('it tries again once per change of a document that still fails', () => {
      vi.useFakeTimers();
      render(<DocEditor doc={getBrokenDoc(true)} />, {
        wrapper: AppWrapper,
      });
      BlockNoteEditorMock.mockClear();

      // No change of the document, no new try.
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(BlockNoteEditorMock).not.toHaveBeenCalled();

      // A burst of updates is one try, and its failure does not start another.
      act(() => {
        mockYDoc.receiveUpdate();
        mockYDoc.receiveUpdate();
        vi.advanceTimersByTime(1000);
      });
      expect(BlockNoteEditorMock).toHaveBeenCalled();
      BlockNoteEditorMock.mockClear();

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(BlockNoteEditorMock).not.toHaveBeenCalled();
      expect(
        screen.getByRole('heading', { name: 'An unexpected error occurred.' }),
      ).toBeInTheDocument();
    });
  });
});

describe('DocCoreEditor', () => {
  const skeletonSelector = '.--docs--doc-editor-content-skeleton';

  test.each([
    [false, 'block-note-editor'],
    [true, 'block-note-reader'],
  ])(
    'it swaps the skeleton for the editor as soon as the provider is ready (readOnly: %s)',
    (readOnly, editorTestId) => {
      const doc = { id: 'test-doc-id', abilities: {} } as any;
      mockProvider.roomname = 'previous-doc-id';

      const { container, rerender } = render(
        <DocCoreEditor doc={doc} readOnly={readOnly} />,
        { wrapper: AppWrapper },
      );

      expect(container.querySelector(skeletonSelector)).toBeInTheDocument();
      expect(screen.queryByTestId(editorTestId)).not.toBeInTheDocument();

      // The editor mounts in the very render the provider gets ready: the
      // skeleton must not fade out before, it would leave the doc empty.
      mockProvider.roomname = 'test-doc-id';
      rerender(<DocCoreEditor doc={doc} readOnly={readOnly} />);

      expect(screen.getByTestId(editorTestId)).toBeInTheDocument();
      expect(container.querySelector(skeletonSelector)).not.toBeInTheDocument();
    },
  );
});
