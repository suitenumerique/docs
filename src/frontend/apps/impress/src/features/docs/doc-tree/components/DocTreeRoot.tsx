import { TreeContextType } from '@gouvfr-lasuite/ui-components';
import { useRouter } from 'next/router';
import { RefObject, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, StyledLink } from '@/components';
import { Doc, SimpleDocItem, useTrans } from '@/docs/doc-management';
import { useDocContextMenuRequest } from '@/docs/doc-management/hooks/useDocContextMenuRequest';
import { useLeftPanelStore } from '@/features/left-panel/stores/useLeftPanelStore';
import { focusMainContentStart } from '@/layouts/utils';
import { useResponsiveStore } from '@/stores/useResponsiveStore';

import { useTreeItemActions } from '../hooks/useTreeItemActions';
import {
  ID_TREE_KEYBOARD_INSTRUCTIONS,
  isWithinTreeItemActions,
} from '../utils';

import { DocTreeItemActions } from './DocTreeItemActions';

type DocTreeRootProps = {
  currentDoc: Doc;
  rootItemRef: RefObject<HTMLDivElement | null>;
  treeContext: TreeContextType<Doc | null>;
};

export const DocTreeRoot = ({
  currentDoc,
  rootItemRef,
  treeContext,
}: DocTreeRootProps) => {
  const { isMobile } = useResponsiveStore();
  const { closePanel } = useLeftPanelStore();
  const { untitledDocument } = useTrans();
  const { t } = useTranslation();
  const router = useRouter();

  const root = treeContext.root;
  const treeApiRef = treeContext.treeApiRef;
  const isSelected =
    !!root?.id && treeContext.treeData.selectedNode?.id === root.id;

  const selectRoot = useCallback(() => {
    if (root) {
      treeContext.treeData.setSelectedNode(root);
    }
  }, [treeContext.treeData, root]);

  const focusRootItem = useCallback(() => {
    rootItemRef.current?.focus();
  }, [rootItemRef]);

  const { onContextMenu, ...contextMenuProps } = useDocContextMenuRequest(
    root?.id,
    Boolean(root?.deleted_at),
  );
  const isContextMenuOpen = Boolean(contextMenuProps.contextMenuRequest);

  const {
    areActionsVisible,
    areActionsTransparent,
    isMenuOpen,
    onMenuOpenChange,
    handleActionsKeyDown,
    itemProps,
  } = useTreeItemActions({
    isContextMenuOpen,
    focusItem: focusRootItem,
  });

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      // The modals opened from the actions menu are portals: React bubbles
      // their keys up to here although this item doesn't contain them.
      if (!event.currentTarget.contains(event.target as Node)) {
        return;
      }

      // F2 / ArrowLeft / ArrowRight / Escape rove within the actions group.
      if (isContextMenuOpen || handleActionsKeyDown(event)) {
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        // ArrowDown enters the sub pages at the first row — from the item
        // itself or from one of its actions, the same as the sub page rows.
        // ArrowUp has nowhere to go (the root is the top) but must not scroll
        // the panel.
        const api = treeApiRef.current;
        const firstNode = api?.firstNode;
        if (event.key === 'ArrowDown' && api && firstNode) {
          api.focus(firstNode);
          // react-arborist only moves DOM focus from the effect that fires
          // when a row's `isFocused` flips to true. When it already considers
          // the first row focused that effect never runs, so move the focus
          // ourselves, the way `focusRow` does in `DocSubPageItem`.
          rootItemRef.current
            ?.closest('[data-testid="doc-tree"]')
            ?.querySelector<HTMLElement>(
              `[data-testid="doc-sub-page-item-${firstNode.id}"]`,
            )
            ?.closest<HTMLElement>('.c__tree-view--row')
            ?.focus();
        }
        return;
      }

      // The remaining keys act on the item itself, never on its focused actions.
      if (isWithinTreeItemActions(event)) {
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();

        // Already on this document: move on to its title rather than reloading.
        if (currentDoc.id === root?.id) {
          focusMainContentStart();
        } else if (root) {
          selectRoot();
          void router.push(`/docs/${root.id}`);
        }
      }
    },
    [
      handleActionsKeyDown,
      isContextMenuOpen,
      selectRoot,
      router,
      currentDoc.id,
      root,
      treeApiRef,
      rootItemRef,
    ],
  );

  if (!root) {
    return null;
  }

  const title = root.title || untitledDocument;

  return (
    <Box
      {...itemProps}
      onContextMenu={onContextMenu}
      ref={rootItemRef}
      data-testid="doc-tree-root-item"
      role="treeitem"
      aria-label={t('Root document {{title}}', {
        description: 'Accessible name of the root doc in the tree',
        title,
      })}
      aria-describedby={ID_TREE_KEYBOARD_INSTRUCTIONS}
      aria-selected={isSelected}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      $css={css`
        padding: var(--c--globals--spacings--2xs);
        border-radius: var(--c--globals--spacings--st);
        width: 100%;
        min-width: 200px;
        background-color: ${
          isSelected || isMenuOpen || isContextMenuOpen
            ? 'var(--c--contextuals--background--semantic--contextual--primary)'
            : 'transparent'
        };

        &:hover {
          background-color: var(
            --c--contextuals--background--semantic--contextual--primary
          );
        }

        &:focus-visible {
          outline: none !important;
          box-shadow: 0 0 0 2px var(--c--globals--colors--brand-500) !important;
          border-radius: var(--c--globals--spacings--st);
        }

        /* Only one focus ring at a time: the toolbar draws its own. */
        &:has(.doc-tree-root-item-actions *:focus) {
          box-shadow: none !important;
        }
      `}
    >
      <StyledLink
        $css={css`
          width: 100%;
        `}
        href={`/docs/${root.id}`}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          selectRoot();
          void router.push(`/docs/${root.id}`);
        }}
        aria-label={`${t('Open root document', { description: 'Accessible name of the link opening the root doc' })}: ${title}`}
        tabIndex={-1} // the item itself is the tab stop
      >
        <Box
          $direction="row"
          $align="center"
          $width="100%"
          onClick={(e) => {
            // The modals opened from the actions menu are portals: React
            // bubbles their clicks up to the link, which would prevent their
            // default (reverting a checkbox) and navigate. Stop them here, as
            // `TreeViewItem` does for the sub pages.
            if (!e.currentTarget.contains(e.target as Node)) {
              e.stopPropagation();
            }
          }}
        >
          <SimpleDocItem doc={root} showDate={true} />
          {areActionsVisible && (
            <DocTreeItemActions
              doc={root}
              isTransparent={areActionsTransparent}
              onOpenChange={onMenuOpenChange}
              {...contextMenuProps}
              onCreateSuccess={(createdDoc) => {
                const newDoc = {
                  ...createdDoc,
                  children: [],
                  childrenCount: 0,
                  parentId: root.id,
                };
                treeContext.treeData.addChild(null, newDoc);

                if (isMobile) {
                  closePanel();
                }
              }}
            />
          )}
        </Box>
      </StyledLink>
    </Box>
  );
};
