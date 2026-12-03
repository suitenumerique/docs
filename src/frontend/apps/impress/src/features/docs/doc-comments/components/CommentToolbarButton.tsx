/**
 * This file is adapted from BlockNote's AddCommentButton component
 * https://github.com/TypeCellOS/BlockNote/blob/main/packages/react/src/components/FormattingToolbar/DefaultButtons/AddCommentButton.tsx
 */

import { CommentsExtension } from '@blocknote/core/comments';
import { FormattingToolbarExtension } from '@blocknote/core/extensions';
import {
  useBlockNoteEditor,
  useComponentsContext,
  useExtension,
  useSelectedBlocks,
} from '@blocknote/react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, Icon } from '@/components';
import { useCunninghamTheme } from '@/cunningham';
import { useDocStore } from '@/features/docs/doc-management';

export const CommentToolbarButton = () => {
  const Components = useComponentsContext();
  const { currentDoc } = useDocStore();
  const { t } = useTranslation();
  const { colorsTokens } = useCunninghamTheme();
  const editor = useBlockNoteEditor();
  // Not `useExtension`, which throws: the version preview has no comments
  const comments =
    editor.getExtension<ReturnType<ReturnType<typeof CommentsExtension>>>(
      'comments',
    );
  const { store } = useExtension(FormattingToolbarExtension);

  const selectedBlocks = useSelectedBlocks(editor);

  const show = useMemo(() => {
    return !!selectedBlocks.find((block) => block.content !== undefined);
  }, [selectedBlocks]);

  if (
    !comments ||
    !show ||
    !editor.isEditable ||
    !Components ||
    !currentDoc?.abilities.comment
  ) {
    return null;
  }

  return (
    <Box $direction="row" className="--docs--comment-toolbar-button">
      <Components.Generic.Toolbar.Button
        className="bn-button"
        onClick={() => {
          comments.startPendingComment();
          store.setState(false);
        }}
        aria-haspopup="dialog"
        data-test="comment-toolbar-button"
        aria-label={t('Add comment', {
          description: 'Editor toolbar button to comment the selected text',
        })}
        mainTooltip={t('Add comment', {
          description: 'Editor toolbar button to comment the selected text',
        })}
      >
        <Icon
          iconName="comment"
          className="--docs--icon-bg"
          $theme="gray"
          $padding="0.15rem"
          $size="md"
        />
      </Components.Generic.Toolbar.Button>
      <Box
        $background={colorsTokens['gray-100']}
        $width="1px"
        $height="70%"
        $margin={{ left: 'var(--c--globals--spacings--4xs)' }}
        $css={css`
          align-self: center;
        `}
      />
    </Box>
  );
};
