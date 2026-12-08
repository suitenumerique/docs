import { TreeViewMoveResult } from '@gouvfr-lasuite/ui-components';
import { useCallback, useRef } from 'react';

import { useMoveDoc } from '@/docs/doc-management';

/**
 * Returns the `beforeMove` handler of the tree. The handler moves the doc with
 * the API first. It moves the doc in the tree (`moveCallback`) only when the
 * API accepts the move. Thus a refused move does not change the tree.
 *
 * Under a new parent, the roles and the abilities of the moved docs can
 * change. For that move, the handler does not skip the tree invalidation,
 * and the tree loads again.
 *
 * While a move is pending, the handler ignores other drops. The tree
 * calculates the position of a drop from the tree as it is at the drop.
 * `moveCallback` applies that position only after the pending move, when the
 * tree can be different.
 */
export const useMoveInTree = (rootId: string) => {
  const { mutateAsync: moveDoc } = useMoveDoc();
  const isMovingRef = useRef(false);

  return useCallback(
    (result: TreeViewMoveResult, moveCallback: () => void) => {
      if (isMovingRef.current) {
        return;
      }
      isMovingRef.current = true;

      const oldParentId = result.oldParentId ?? rootId;
      const newParentId = result.newParentId ?? rootId;

      moveDoc({
        sourceDocumentId: result.sourceId,
        targetDocumentId: result.targetModeId,
        position: result.mode,
        skipTreeInvalidation: oldParentId === newParentId,
      })
        .then(moveCallback, () => {
          // `useMoveDoc` shows the reason of the refusal
        })
        .finally(() => {
          isMovingRef.current = false;
        });
    },
    [moveDoc, rootId],
  );
};
