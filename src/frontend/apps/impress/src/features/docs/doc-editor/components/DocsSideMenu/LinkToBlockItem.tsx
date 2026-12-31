import { SideMenuExtension } from '@blocknote/core/extensions';
import {
  useBlockNoteEditor,
  useComponentsContext,
  useExtensionState,
} from '@blocknote/react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { Box } from '@/components';
import { useClipboard } from '@/hooks';
import LinkIcon from '@/icons/link.svg';
import { useResponsiveStore } from '@/stores/useResponsiveStore';

import type { DocsBlockNoteEditor } from '../../types';

export const LinkToBlockItem = () => {
  const { t } = useTranslation();
  const { isMobile } = useResponsiveStore();
  const Components = useComponentsContext();
  const editor: DocsBlockNoteEditor = useBlockNoteEditor();
  const copyToClipboard = useClipboard();
  const blockId = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.blockId,
  });

  const copyLinkToBlock = useCallback(() => {
    if (!blockId) {
      return;
    }

    copyToClipboard(
      `${window.location.origin}${window.location.pathname}#${blockId}`,
      t('Link Copied !', {
        description: 'Toast confirming a link was copied to the clipboard',
      }),
      t('Failed to copy link', {
        description: 'Toast shown when copying a link failed',
      }),
    );

    if (!isMobile) {
      editor.focus();
    }

    editor.setTextCursorPosition(blockId, 'end');
  }, [blockId, copyToClipboard, editor, isMobile, t]);

  if (Components === undefined || blockId === undefined) {
    return null;
  }

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={copyLinkToBlock}
    >
      <Box $align="center" $gap="xxs" $direction="row">
        <LinkIcon width="16" height="16" aria-hidden="true" />
        {t('Copy link to block', {
          description:
            'Editor side menu action copying a link to the current block',
        })}
      </Box>
    </Components.Generic.Menu.Item>
  );
};
