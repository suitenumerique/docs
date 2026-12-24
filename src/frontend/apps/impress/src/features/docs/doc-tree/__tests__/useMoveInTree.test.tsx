import {
  TreeViewMoveModeEnum,
  TreeViewMoveResult,
} from '@gouvfr-lasuite/ui-components';
import { QueryClient } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { KEY_DOC_TREE } from '../api/useDocTree';
import { useMoveInTree } from '../hooks/useMoveInTree';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
}));

vi.mock('@gouvfr-lasuite/ui-components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@gouvfr-lasuite/ui-components')>()),
  useToastProvider: () => ({ toast: mocks.toast }),
}));

const MOVE_URL = 'http://test.jest/api/v1.0/documents/doc-id/move/';

const RESULT: TreeViewMoveResult = {
  sourceId: 'doc-id',
  targetModeId: 'target-id',
  mode: TreeViewMoveModeEnum.LAST_CHILD,
  index: 0,
  oldParentId: 'root-id',
  newParentId: null,
};

/**
 * Mocks the move endpoint with a response that the test sends with `send`.
 */
const mockPendingMove = () => {
  let send = () => {};
  fetchMock.post(
    MOVE_URL,
    () =>
      new Promise((resolve) => {
        send = () => resolve({ status: 200, body: {} });
      }),
  );
  return () => send();
};

const isTreeInvalidated = (
  calls: Parameters<QueryClient['invalidateQueries']>[],
) => calls.some(([filters]) => filters?.queryKey?.[0] === KEY_DOC_TREE);

describe('useMoveInTree', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    mocks.toast.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not move the doc in the tree when the API refuses the move', async () => {
    fetchMock.post(MOVE_URL, {
      status: 403,
      body: { detail: 'Only an owner can move it.' },
    });
    const moveCallback = vi.fn();

    const { result } = renderHook(() => useMoveInTree('root-id'), {
      wrapper: AppWrapper,
    });
    result.current(RESULT, moveCallback);

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalled();
    });
    // Let the refusal handler run
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(moveCallback).not.toHaveBeenCalled();
  });

  it.each([
    ['skips the tree invalidation under the same parent', null, false],
    ['invalidates the tree under a new parent', 'new-parent-id', true],
  ])(
    'moves the doc in the tree after the API accepts the move, and %s',
    async (_label, newParentId, treeInvalidated) => {
      const invalidateQueries = vi.spyOn(
        QueryClient.prototype,
        'invalidateQueries',
      );
      const send = mockPendingMove();
      const moveCallback = vi.fn();

      const { result } = renderHook(() => useMoveInTree('root-id'), {
        wrapper: AppWrapper,
      });
      result.current({ ...RESULT, newParentId }, moveCallback);

      await waitFor(() => {
        expect(fetchMock.callHistory.called(MOVE_URL)).toBe(true);
      });
      expect(moveCallback).not.toHaveBeenCalled();

      send();

      await waitFor(() => {
        expect(moveCallback).toHaveBeenCalled();
      });
      expect(
        JSON.parse(
          fetchMock.callHistory.lastCall(MOVE_URL)?.options.body as string,
        ),
      ).toEqual({
        target_document_id: 'target-id',
        position: TreeViewMoveModeEnum.LAST_CHILD,
      });
      expect(isTreeInvalidated(invalidateQueries.mock.calls)).toBe(
        treeInvalidated,
      );
    },
  );

  it('ignores a drop while a move is pending', async () => {
    const send = mockPendingMove();
    const firstMoveCallback = vi.fn();
    const secondMoveCallback = vi.fn();

    const { result } = renderHook(() => useMoveInTree('root-id'), {
      wrapper: AppWrapper,
    });
    result.current(RESULT, firstMoveCallback);
    await waitFor(() => {
      expect(fetchMock.callHistory.called(MOVE_URL)).toBe(true);
    });
    result.current(RESULT, secondMoveCallback);

    send();

    await waitFor(() => {
      expect(firstMoveCallback).toHaveBeenCalled();
    });
    expect(fetchMock.callHistory.calls(MOVE_URL)).toHaveLength(1);
    expect(secondMoveCallback).not.toHaveBeenCalled();

    // After the move, the next drop goes to the API again
    fetchMock.removeRoutes();
    fetchMock.post(MOVE_URL, { status: 200, body: {} });
    const thirdMoveCallback = vi.fn();
    result.current(RESULT, thirdMoveCallback);

    await waitFor(() => {
      expect(thirdMoveCallback).toHaveBeenCalled();
    });
    expect(fetchMock.callHistory.calls(MOVE_URL)).toHaveLength(2);
  });
});
