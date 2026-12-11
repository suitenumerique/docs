import { MenuItem, useContextMenuContext } from '@gouvfr-lasuite/ui-components';
import { useLayoutEffect, useRef, useState } from 'react';

import { useFocusStore } from '@/stores';

import {
  DocContextMenuProps,
  DocContextMenuRequest,
} from './useDocContextMenuRequest';

export const DOC_CONTEXT_MENU_OPEN = 'docs:document-context-menu-open';

type ContextMenuItem = MenuItem & { showSeparator?: boolean };

type OpenRequest = {
  request: DocContextMenuRequest;
  previouslyFocused: Element | null;
  skipFocusRestore: boolean;
};

export const useDocContextMenu = ({
  contextMenuRequest,
  onContextMenuClose,
  items,
  isModalOpen,
}: DocContextMenuProps & {
  items: ContextMenuItem[];
  isModalOpen: boolean;
}) => {
  const menu = useContextMenuContext();
  const owned = useRef<OpenRequest>(null);
  const lastOpened = useRef<DocContextMenuRequest>(null);
  const [dismissed, setDismissed] = useState<OpenRequest>();

  useLayoutEffect(() => {
    if (!contextMenuRequest) {
      if (owned.current) {
        menu.close();
      }
      return;
    }

    const current = owned.current;
    const owner: OpenRequest =
      current?.request === contextMenuRequest
        ? current
        : {
            request: contextMenuRequest,
            previouslyFocused: document.activeElement,
            skipFocusRestore: false,
          };
    const menuItems = items.flatMap<MenuItem>((item) => {
      if ('type' in item) {
        return [item];
      }
      if (item.isHidden) {
        return [];
      }
      const { showSeparator, ...action } = item;
      return [
        {
          ...action,
          callback: () => {
            owner.skipFocusRestore = true;
            useFocusStore.getState().addLastFocus(owner.request.focusTarget);
            return action.callback?.();
          },
        },
        ...(showSeparator ? [{ type: 'separator' as const }] : []),
      ];
    });

    if (lastOpened.current === contextMenuRequest) {
      if (current?.request === contextMenuRequest) {
        menu.updateItems(menuItems);
      }
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (owned.current !== owner) {
        return;
      }
      if (event.button === 2) {
        owner.skipFocusRestore = true;
        menu.close();
      } else if (
        event.target instanceof Element &&
        !event.target.closest('.react-aria-Popover')
      ) {
        owner.skipFocusRestore = true;
      }
    };
    document.dispatchEvent(new Event(DOC_CONTEXT_MENU_OPEN));
    menu.open({
      position: contextMenuRequest.position,
      items: menuItems,
      onBlur: () => {
        document.removeEventListener('pointerdown', handlePointerDown, true);
        if (owned.current === owner) {
          owned.current = null;
          setDismissed(owner);
        }
      },
    });
    lastOpened.current = contextMenuRequest;
    owned.current = owner;
    document.addEventListener('pointerdown', handlePointerDown, true);
  }, [contextMenuRequest, items, menu]);

  useLayoutEffect(
    () => () => {
      if (owned.current) {
        owned.current = null;
        lastOpened.current = null;
        menu.close();
      }
    },
    [menu],
  );

  useLayoutEffect(() => {
    if (!dismissed) {
      return;
    }
    // The provider runs the action before onBlur. Release the row request
    // after the same commit has reported any newly opened dialog.
    onContextMenuClose?.(dismissed.request);
    setDismissed(undefined);
    if (isModalOpen) {
      return;
    }
    const { focusTarget } = dismissed.request;
    if (useFocusStore.getState().lastFocusedElement === focusTarget) {
      useFocusStore.getState().restoreFocus();
    } else if (!dismissed.skipFocusRestore) {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (
          focusTarget.isConnected &&
          !active?.closest('.react-aria-Popover, [role="menu"]') &&
          (active === document.body || active === dismissed.previouslyFocused)
        ) {
          focusTarget.focus({ preventScroll: true });
        }
      });
    }
  }, [dismissed, isModalOpen, onContextMenuClose]);
};
