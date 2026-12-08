import {
  TreeViewMoveModeEnum,
  TreeViewMoveResult,
} from '@gouvfr-lasuite/ui-components';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMoveInTree } from '../hooks/useMoveInTree';

const mocks = vi.hoisted(() => ({
  moveDoc: vi.fn(),
}));

vi.mock('@/docs/doc-management', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/docs/doc-management')>()),
  useMoveDoc: () => ({ mutateAsync: mocks.moveDoc }),
}));

const RESULT: TreeViewMoveResult = {
  sourceId: 'doc-id',
  targetModeId: 'target-id',
  mode: TreeViewMoveModeEnum.LAST_CHILD,
  index: 0,
  oldParentId: 'root-id',
  newParentId: null,
};

describe('useMoveInTree', () => {
  beforeEach(() => {
    mocks.moveDoc.mockReset();
  });

  it('does not move the doc in the tree when the API refuses the move', async () => {
    mocks.moveDoc.mockRejectedValue(new Error('refused'));
    const moveCallback = vi.fn();

    const { result } = renderHook(() => useMoveInTree('root-id'));
    result.current(RESULT, moveCallback);

    await waitFor(() => {
      expect(mocks.moveDoc).toHaveBeenCalled();
    });
    // Let the refusal handler run
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(moveCallback).not.toHaveBeenCalled();
  });

  it.each([
    ['skips the tree invalidation under the same parent', null, true],
    ['invalidates the tree under a new parent', 'new-parent-id', false],
  ])(
    'moves the doc in the tree after the API accepts the move, and %s',
    async (_label, newParentId, skipTreeInvalidation) => {
      mocks.moveDoc.mockResolvedValue(undefined);
      const moveCallback = vi.fn();

      const { result } = renderHook(() => useMoveInTree('root-id'));
      result.current({ ...RESULT, newParentId }, moveCallback);

      await waitFor(() => {
        expect(moveCallback).toHaveBeenCalled();
      });
      expect(mocks.moveDoc).toHaveBeenCalledWith({
        sourceDocumentId: 'doc-id',
        targetDocumentId: 'target-id',
        position: TreeViewMoveModeEnum.LAST_CHILD,
        skipTreeInvalidation,
      });
    },
  );
});
