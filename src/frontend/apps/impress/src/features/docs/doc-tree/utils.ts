import {
  TreeContext,
  TreeContextType,
  TreeDataItem,
  TreeViewDataType,
  TreeViewNodeTypeEnum,
} from '@gouvfr-lasuite/ui-components';
import { useContext } from 'react';

import { Doc } from '../doc-management';
// Not from the index: a value from it would close an import cycle
import { Role } from '../doc-management/types';

export const CLASS_TREE_ITEM_ACTIONS = 'doc-tree-root-item-actions';

export const ID_TREE_KEYBOARD_INSTRUCTIONS = 'doc-tree-keyboard-instructions';

export const isWithinTreeItemActions = (event: React.SyntheticEvent) =>
  !!(event.target as HTMLElement | null)?.closest(
    `.${CLASS_TREE_ITEM_ACTIONS}`,
  );

/**
 * Type guard to check if a tree node value is a Doc (as opposed to a
 * ui-kit synthetic node like VIEW_MORE, SEPARATOR, TITLE, or SIMPLE_NODE).
 */
export const isDocNode = (
  value: TreeViewDataType<Doc>,
): value is TreeViewDataType<Doc> & Doc => {
  return !value.nodeType || value.nodeType === TreeViewNodeTypeEnum.NODE;
};

export const subPageToTree = (children: Doc[]): TreeViewDataType<Doc>[] => {
  children.forEach((child) => {
    child.childrenCount = child.numchild ?? 0;
    subPageToTree(child.children ?? []);
  });
  return children;
};

export const useTreeContextOrNull = <T = Doc>(): TreeContextType<T> | null =>
  useContext(TreeContext);

/**
 * The doc tree keeps its own copy of each doc (`treeContext.treeData` /
 * `treeContext.root`), which react-query cache invalidations don't reach. Code
 * mutating a doc from a tree item must sync the changed fields into the tree by
 * hand, otherwise the tree UI stays stale until it is reloaded.
 *
 * Never call `treeData.updateNode` in the same tick as `handleMove`,
 * `addChild` or `deleteNode`: it rebuilds the node from the children of the
 * last render and brings back the ones just moved or removed (duplicate React
 * keys). Pass `keepFocus: true` to update the node in place instead.
 *
 * No-op when there is no tree context (e.g. the doc grid or the doc header),
 * where the react-query cache is the single source of truth.
 */
export const syncDocInTree = (
  treeContext: TreeContextType<Doc> | null,
  docId: string,
  data: Partial<Doc>,
  options?: { keepFocus?: boolean },
) => {
  if (!treeContext) {
    return;
  }

  const { root } = treeContext;
  if (root && root.id === docId) {
    treeContext.setRoot({ ...root, ...data });
  } else if (options?.keepFocus) {
    // `updateNode` rebuilds the row and loses the focus inside it.
    const node = treeContext.treeData.getNode(docId);
    if (node) {
      Object.assign(node, data);
    }
  } else if (treeContext.treeData.getNode(docId)) {
    treeContext.treeData.updateNode(docId, data);
  }

  if (!options?.keepFocus) {
    treeContext.treeApiRef.current?.focus(docId);
  }
};

/**
 * Rebuilds the item of a doc with `updateNode`, giving the focus back to the
 * button of the item that held it (e.g. the emoji one), which the rebuild
 * would otherwise drop on the body. The new row is found again by position.
 */
export const updateNodeKeepingButtonFocus = (
  treeContext: TreeContextType<Doc>,
  docId: string,
  data: Partial<Doc>,
) => {
  const getButtons = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        `[data-testid="doc-sub-page-item-${docId}"] button`,
      ),
    );
  const focusedIndex = getButtons().findIndex(
    (button) => button === document.activeElement,
  );

  treeContext.treeData.updateNode(docId, data);

  if (focusedIndex !== -1) {
    requestAnimationFrame(() => getButtons()[focusedIndex]?.focus());
  }
};

/**
 * Adds `delta` to the `numchild` of a doc kept by the tree, so what reads it
 * (e.g. the duplicate action of its item) doesn't go stale when a child is
 * created or deleted. No-op when the tree doesn't hold the doc.
 *
 * `keepFocus` updates the node in place (see `syncDocInTree`): required when
 * the tree structure changes in the same tick, because `updateNode` rebuilds
 * the node from the children of the last render and would bring back the
 * ones that were just moved or removed.
 */
export const addToNumchildInTree = (
  treeContext: TreeContextType<Doc> | TreeContextType<Doc | null> | null,
  docId: string,
  delta: number,
  options?: { keepFocus?: boolean },
) => {
  if (!treeContext) {
    return;
  }

  const node: TreeViewDataType<Doc> | null | undefined =
    treeContext.root?.id === docId
      ? treeContext.root
      : treeContext.treeData.getNode(docId);
  if (!node || !isDocNode(node)) {
    return;
  }

  const numchild = Math.max(0, node.numchild + delta);
  node.numchild = numchild;
  syncDocInTree(
    treeContext as TreeContextType<Doc>,
    docId,
    { numchild },
    options,
  );
};

export const reloadTree = (treeContext: TreeContextType<Doc | null> | null) => {
  treeContext?.setRoot(null);
};

/**
 * Inserts a newly created doc into the tree as a sibling of `parentDocId`
 * (the doc it was created from) and selects it, avoiding a full tree reload.
 */
export const addDocToTree = (
  treeContext: TreeContextType<Doc | null> | null,
  parentDocId: string,
  newDoc: Doc,
) => {
  if (!treeContext) {
    return;
  }

  const parentId = treeContext.treeData.getParentId(parentDocId) as
    string | null;

  treeContext.treeData.addChild(parentId, {
    ...newDoc,
    children: [],
    childrenCount: newDoc.numchild ?? 0,
  });
  treeContext.treeData.setSelectedNode(newDoc);
};

/**
 * Removes a doc from the tree once `navigation` resolves, deferred by the
 * same delay used elsewhere (DocToolBox move/remove) so react-arborist isn't
 * asked to delete a node that's still selected mid route transition.
 */
export const deleteDocFromTreeAfterNavigate = (
  treeContext: TreeContextType<Doc | null> | null,
  docId: string,
  navigation: Promise<unknown>,
) => {
  void navigation.then(() => {
    setTimeout(() => {
      treeContext?.treeData.deleteNode(docId);
    }, 100);
  });
};

export const findIndexInTree = (
  nodes: TreeDataItem<TreeViewDataType<Doc>>[],
  key: string,
) => {
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].key === key) {
      return i;
    }
    if (nodes[i].children?.length ?? 0 > 0) {
      const childIndex: number = nodes[i].children
        ? findIndexInTree(nodes[i].children ?? [], key)
        : -1;

      if (childIndex !== -1) {
        return childIndex;
      }
    }
  }
  return -1;
};

/**
 * Finds the item of a doc in the tree. Unlike `treeData.getNode`, which
 * returns the doc it was loaded with, the children of the item follow the
 * updates of the tree (`updateNode`, `addChild`, `deleteNode`).
 */
export const findItemInTree = (
  nodes: TreeDataItem<TreeViewDataType<Doc>>[],
  key: string,
): TreeDataItem<TreeViewDataType<Doc>> | undefined => {
  for (const node of nodes) {
    if (node.key === key) {
      return node;
    }
    const found = findItemInTree(node.children ?? [], key);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/**
 * Whether the backend accepts to move a doc under a new parent of its tree
 * (the `move` action of the documents API). Each is given with its ancestors,
 * from the root of the tree: `docPath` ends with the doc, `newParentPath` with
 * the new parent.
 */
export const canMoveInTree = (docPath: Doc[], newParentPath: Doc[]) => {
  const doc = docPath.at(-1);
  const newParent = newParentPath.at(-1);
  if (!doc || !newParent?.abilities.move) {
    return false;
  }

  // The doc leaves the branch below the deepest ancestor shared by its old and
  // new parents: the user must manage the top of that branch
  let shared = 0;
  while (
    shared < docPath.length - 1 &&
    docPath[shared].id === newParentPath[shared]?.id
  ) {
    shared++;
  }
  const branchTop = docPath[shared];
  if (branchTop.id !== doc.id && !branchTop.abilities.move) {
    return false;
  }

  // The owner role is only granted by an owner
  return !(newParent.user_role === Role.OWNER && doc.user_role !== Role.OWNER);
};
