import {
  OpenMap,
  TreeDataItem,
  TreeView,
  TreeViewMoveResult,
  useTreeContext,
} from '@gouvfr-lasuite/ui-components';
import { useRouter } from 'next/router';
import { RefObject, memo, useCallback, useEffect } from 'react';
import { NodeApi } from 'react-arborist';

import { Overlayer } from '@/components';
import { Doc, useMoveDoc } from '@/docs/doc-management';
import { focusMainContentStart } from '@/layouts/utils';
import { useResponsiveStore } from '@/stores/useResponsiveStore';

import {
  addToNumchildInTree,
  canMoveInTree,
  isDocNode,
  isWithinTreeItemActions,
} from '../utils';

import { DocSubPageItem } from './DocSubPageItem';

interface DocTreeSubPagesProps {
  isDeleted: boolean;
  treeRoot: HTMLElement;
  initialOpenState: OpenMap;
  rootNodeId: string;
  rootItemRef: RefObject<HTMLDivElement | null>;
}

export const DocTreeSubpages = memo(function DocTreeSubpages({
  isDeleted,
  treeRoot,
  initialOpenState,
  rootNodeId,
  rootItemRef,
}: DocTreeSubPagesProps) {
  const { hasCoarsePointer } = useResponsiveStore();
  const treeContext = useTreeContext<Doc | null>();
  const { mutateAsync: moveDoc } = useMoveDoc();
  const { query } = useRouter();

  /**
   * The root item is the tree's only Tab stop; the sub pages are reached from
   * it with the arrow keys. react-arborist hardcodes `tabIndex=0` on its
   * container and `ui-components` does not forward `renderContainer`, so the
   * attribute is corrected here. React leaves it alone afterwards: it only
   * writes an attribute when the rendered prop value changes, and this one
   * stays `0` for the lifetime of the container.
   *
   * It also hardcodes `role="tree"`, but `DocTree` already owns that role and a
   * tree cannot contain another one: the sub pages are the root item's group.
   */
  useEffect(() => {
    const container = treeRoot.querySelector<HTMLElement>(
      '.c__tree-view--container [role="tree"]',
    );
    container?.setAttribute('tabindex', '-1');
    container?.setAttribute('role', 'group');
  }, [treeRoot]);

  /**
   * Tell react-arborist the focus left, so it stops considering its last row
   * focused. Opening a doc reloads the tree, and remounting a row it still
   * believes is focused makes it take the focus back from the doc title.
   *
   * Its own container does the same, but on a React `onBlur` that never fires
   * when the row is unmounted along with the tree.
   */
  const treeApiRef = treeContext?.treeApiRef;
  useEffect(() => {
    const handleFocusOut = (event: FocusEvent) => {
      if (!treeRoot.contains(event.relatedTarget as Node | null)) {
        treeApiRef?.current?.onBlur();
      }
    };

    treeRoot.addEventListener('focusout', handleFocusOut);
    return () => treeRoot.removeEventListener('focusout', handleFocusOut);
  }, [treeRoot, treeApiRef]);

  const handleMove = useCallback(
    async (result: TreeViewMoveResult) => {
      try {
        await moveDoc({
          sourceDocumentId: result.sourceId,
          targetDocumentId: result.targetModeId,
          position: result.mode,
          skipTreeInvalidation: true,
        });
      } catch {
        // Refused: `useMoveDoc` tells why, and the tree is left as it was
        return;
      }

      // The tree holds its own `numchild` of the parents, which the actions
      // of their item (e.g. duplicate) read. Updated in place and before the
      // move, as `updateNode` would resurrect the moved doc under its old parent.
      const rootId = treeContext?.root?.id;
      const oldParentId = result.oldParentId ?? rootId;
      const newParentId = result.newParentId ?? rootId;
      if (oldParentId && newParentId && oldParentId !== newParentId) {
        addToNumchildInTree(treeContext, oldParentId, -1, { keepFocus: true });
        addToNumchildInTree(treeContext, newParentId, 1, { keepFocus: true });
      }

      treeContext?.treeData.handleMove(result);
    },
    [moveDoc, treeContext],
  );

  const canDrop = useCallback(
    ({
      parentNode,
      dragNodes,
    }: {
      parentNode: NodeApi<TreeDataItem<Doc>> | null;
      dragNodes: NodeApi<TreeDataItem<Doc>>[];
    }) => {
      const root = treeContext?.root;
      if (hasCoarsePointer || !root) {
        return false;
      }

      // A node with its ancestors, from the root of the tree, which is not a
      // node: the top-level nodes hang from react-arborist's internal root
      const pathOf = (node: NodeApi<TreeDataItem<Doc>> | null) => {
        const docs: Doc[] = [];
        for (let current = node; current && !current.isRoot;) {
          const value = current.data.value;
          if (isDocNode(value)) {
            docs.unshift(value);
          }
          current = current.parent;
        }
        return [root, ...docs];
      };

      const newParentPath = pathOf(parentNode);
      return dragNodes.every((node) =>
        canMoveInTree(pathOf(node), newParentPath),
      );
    },
    [hasCoarsePointer, treeContext?.root],
  );

  const canDrag = useCallback(
    (node: TreeDataItem<Doc>) => {
      if (!isDocNode(node.value)) {
        return false;
      }
      return node.value.abilities.move && !hasCoarsePointer;
    },
    [hasCoarsePointer],
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Tab') {
        e.stopPropagation();
        if (e.shiftKey) {
          e.preventDefault();
          rootItemRef.current?.focus();
        }
        return;
      }

      // ArrowUp on the first row leaves the sub pages for the root item;
      // deeper rows fall through to the tree's own row-to-row navigation.
      if (e.key === 'ArrowUp' && !isWithinTreeItemActions(e)) {
        const api = treeContext?.treeApiRef.current;
        if (api && !api.prevNode) {
          e.preventDefault();
          e.stopPropagation();
          rootItemRef.current?.focus();
        }
        return;
      }

      if (e.key !== 'Enter') {
        return;
      }

      // Classes rendered by the `ui-components` TreeView / TreeViewItem.
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        !(
          target.classList.contains('c__tree-view--row') ||
          target.classList.contains('c__tree-view--node')
        )
      ) {
        return;
      }

      // Already on this document: move on to its title rather than reloading.
      // react-arborist puts `role="treeitem"` on the row itself, not inside it.
      if (e.currentTarget.getAttribute('aria-selected') === 'true') {
        e.preventDefault();
        focusMainContentStart();
        return;
      }

      e.currentTarget
        .querySelector<HTMLDivElement>('.c__tree-view--node')
        ?.click();
    },
    [rootItemRef, treeContext],
  );

  return (
    <Overlayer isOverlay={isDeleted} inert>
      <TreeView
        dndRootElement={treeRoot}
        initialOpenState={initialOpenState}
        afterMove={handleMove}
        selectedNodeId={
          (query.id as string | undefined) ??
          treeContext?.initialTargetId ??
          undefined
        }
        canDrop={canDrop}
        canDrag={canDrag}
        rootNodeId={rootNodeId}
        renderNode={DocSubPageItem}
        rowProps={{
          onKeyDown: handleRowKeyDown,
        }}
      />
    </Overlayer>
  );
});
