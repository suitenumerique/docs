import { BlockNoteEditor, PartialBlock } from '@blocknote/core';
import { afterEach, describe, expect, it } from 'vitest';

import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';

import { insertDictatedText, setDictationPreview } from '../libs/editorText';

let editor: BlockNoteEditor;

const createEditor = (block: PartialBlock) => {
  editor = BlockNoteEditor.create({ initialContent: [{ id: 'a', ...block }] });
  editor.mount(document.createElement('div'));
  editor.setTextCursorPosition('a', 'end');
  return editor as unknown as DocsBlockNoteEditor;
};

const getPreview = () =>
  editor.prosemirrorView.dom.querySelector('.--docs--dictation-preview')
    ?.textContent;

const getTexts = () =>
  editor.document.map(({ type, content }) => [
    type,
    Array.isArray(content)
      ? content.map((item) => ('text' in item ? item.text : '')).join('')
      : undefined,
  ]);

afterEach(() => {
  editor._tiptapEditor.destroy();
});

describe('insertDictatedText', () => {
  it('separates the sentences with a space, one after the other', () => {
    const docsEditor = createEditor({ type: 'paragraph' });

    insertDictatedText(docsEditor, 'First one.');
    insertDictatedText(docsEditor, 'Second one.');

    expect(getTexts()[0]).toEqual(['paragraph', 'First one. Second one.']);
  });

  it('does not double an existing space', () => {
    const docsEditor = createEditor({ type: 'paragraph', content: 'Hello ' });

    insertDictatedText(docsEditor, 'world');

    expect(getTexts()[0]).toEqual(['paragraph', 'Hello world']);
  });

  it.each([
    ['fin', 'First one. Second one. fin'],
    [', fin', 'First one. Second one., fin'],
  ])('separates the sentences from the text after them: %s', (after, text) => {
    const docsEditor = createEditor({ type: 'paragraph', content: after });
    editor.setTextCursorPosition('a', 'start');

    insertDictatedText(docsEditor, 'First one.');
    insertDictatedText(docsEditor, 'Second one.');

    expect(getTexts()[0]).toEqual(['paragraph', text]);
  });

  it('keeps a selected image and writes below it', () => {
    const docsEditor = createEditor({ type: 'image' });

    insertDictatedText(docsEditor, 'First one.');
    insertDictatedText(docsEditor, 'Second one.');

    expect(getTexts().slice(0, 2)).toEqual([
      ['image', undefined],
      ['paragraph', 'First one. Second one.'],
    ]);
  });
});

describe('setDictationPreview', () => {
  it('shows the draft without writing it in the document', () => {
    const docsEditor = createEditor({ type: 'paragraph', content: 'Hello' });

    setDictationPreview(docsEditor, 'wor');
    expect(getPreview()).toBe(' wor');

    setDictationPreview(docsEditor, 'world');
    expect(getPreview()).toBe(' world');
    expect(getTexts()[0]).toEqual(['paragraph', 'Hello']);

    setDictationPreview(docsEditor);
    expect(getPreview()).toBeUndefined();
  });

  it('separates the draft from the text after it', () => {
    const docsEditor = createEditor({ type: 'paragraph', content: 'fin' });
    editor.setTextCursorPosition('a', 'start');

    setDictationPreview(docsEditor, 'wor');

    expect(getPreview()).toBe('wor ');
  });

  it('ignores an editor already unmounted', () => {
    const docsEditor = createEditor({ type: 'paragraph' });
    editor.unmount();

    expect(() => setDictationPreview(docsEditor)).not.toThrow();
  });
});
