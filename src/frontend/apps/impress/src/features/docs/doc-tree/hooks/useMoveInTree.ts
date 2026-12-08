import { TreeViewMoveResult } from '@gouvfr-lasuite/ui-components';
import { useCallback } from 'react';

import { useMoveDoc } from '@/docs/doc-management';

/**
 * Returns the `beforeMove` handler of the tree. The handler moves the doc with
 * the API first. It moves the doc in the tree (`moveCallback`) only when the
 * API accepts the move. Thus a refused move does not change the tree.
 *
 * Under a new parent, the roles and the abilities of the moved docs can
 * change. For that move, the handler does not skip the tree invalidation,
 * and the tree loads again.
 */
export const useMoveInTree = (rootId: string) => {
  const { mutateAsync: moveDoc } = useMoveDoc();

  return useCallback(
    (result: TreeViewMoveResult, moveCallback: () => void) => {
      const oldParentId = result.oldParentId ?? rootId;
      const newParentId = result.newParentId ?? rootId;

      moveDoc({
        sourceDocumentId: result.sourceId,
        targetDocumentId: result.targetModeId,
        position: result.mode,
        skipTreeInvalidation: oldParentId === newParentId,
      }).then(moveCallback, () => {
        // `useMoveDoc` shows the reason of the refusal
      });
    },
    [moveDoc, rootId],
  );
};
