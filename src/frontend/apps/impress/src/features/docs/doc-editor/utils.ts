import { DocsBlockNoteEditor } from './types';

export const getWordCount = (editor?: DocsBlockNoteEditor): number => {
  const doc = editor?._tiptapEditor?.state.doc;
  const text = doc ? doc.textBetween(0, doc.content.size, '\n') : '';
  const trimmed = text.trim();

  return trimmed ? trimmed.split(/\s+/).length : 0;
};
