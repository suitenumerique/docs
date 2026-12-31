import { EditorState, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';

/** Separates the dictated text from the words around it. */
const withSpaces = ({ selection }: EditorState, text: string) => {
  const { $from, $to } = selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, null, ' ');
  const after = $to.parent.textBetween(
    $to.parentOffset,
    $to.parent.content.size,
    null,
    ' ',
  );
  const leading = /\S$/.test(before) ? ' ' : '';
  // No space before a punctuation mark
  const trailing = /^[\p{L}\p{N}]/u.test(after) ? ' ' : '';

  return leading + text + trailing;
};

const isInText = ({ selection }: EditorState) =>
  selection instanceof TextSelection && selection.$from.parent.inlineContent;

/**
 * Inserts the text where the user would type it. When a block without text is
 * selected (an image, a table…), it goes in a new paragraph below, instead of
 * replacing the block.
 */
export const insertDictatedText = (
  editor: DocsBlockNoteEditor,
  text: string,
) => {
  const state = editor.prosemirrorState;
  if (isInText(state)) {
    const spacedText = withSpaces(state, text);
    editor.transact((tr) => tr.insertText(spacedText).scrollIntoView());
    return;
  }

  const [paragraph] = editor.insertBlocks(
    [{ type: 'paragraph', content: text }],
    editor.getTextCursorPosition().block,
    'after',
  );
  editor.setTextCursorPosition(paragraph, 'end');
};

/**
 * Shows the words still being recognized after the caret. It is a decoration:
 * the draft is neither in the document, nor sent to the collaborators, nor in
 * the undo history.
 */
export const setDictationPreview = (
  editor: DocsBlockNoteEditor,
  text?: string,
) => {
  // Reading the view of an unmounted editor throws
  if (editor._tiptapEditor.isDestroyed) {
    return;
  }

  editor.prosemirrorView.setProps({
    decorations: text
      ? (state) => {
          if (!isInText(state)) {
            return null;
          }
          const preview = withSpaces(state, text);

          return DecorationSet.create(state.doc, [
            Decoration.widget(
              state.selection.to,
              () => {
                const element = document.createElement('span');
                element.className = '--docs--dictation-preview';
                element.style.opacity = '0.6';
                element.textContent = preview;
                return element;
              },
              { side: 1, key: preview, ignoreSelection: true },
            ),
          ]);
        }
      : undefined,
  });
};
