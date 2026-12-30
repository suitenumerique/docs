import {
  BlockNoteEditor,
  BlockNoteSchema,
  defaultInlineContentSpecs,
  selectedFragmentToHTML,
} from '@blocknote/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { TextSelection } from '@tiptap/pm/state';
import { Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { KEY_DOC } from '@/docs/doc-management';

import { InterlinkingLinkInlineContent } from '../InterlinkingLinkInlineContent';

const DOC_ID = '6f1e4c9a-2f6b-4a3e-9d5c-1b2a3c4d5e6f';
const DOC_URL = `${window.location.origin}/docs/${DOC_ID}/#block-1`;

const schema = BlockNoteSchema.create({
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    interlinkingLinkInline: InterlinkingLinkInlineContent,
  },
});

const editors: BlockNoteEditor<
  typeof schema.blockSchema,
  typeof schema.inlineContentSchema,
  typeof schema.styleSchema
>[] = [];
const roots: Root[] = [];

const createEditor = () => {
  const editor = BlockNoteEditor.create({
    schema,
    initialContent: [
      {
        id: 'source',
        type: 'paragraph',
        content: [
          'See ',
          {
            type: 'interlinkingLinkInline',
            props: { docId: DOC_ID, blockId: 'block-1' },
          },
          ' here',
        ],
      },
      { id: 'target', type: 'paragraph' },
    ],
  });
  editor.mount(document.createElement('div'));

  // The doc already loaded, as in the app: the external HTML reads its title
  // from the query cache
  const queryClient = new QueryClient();
  queryClient.setQueryData([KEY_DOC, { id: DOC_ID }], {
    id: DOC_ID,
    title: 'My doc',
  });
  // Set by the editor view in the app, the React specs need it to render
  editor.elementRenderer = (node, container) => {
    const root = createRoot(container);
    roots.push(root);
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>,
      ),
    );
  };

  editors.push(editor);
  return editor;
};

/**
 * What the copy and the cut of the editor put in the clipboard, for the text
 * of the source block. The block-handle drag serializes the same nodes
 * through another BlockNote function, not called here.
 */
const copySourceText = (editor: ReturnType<typeof createEditor>) => {
  editor.setTextCursorPosition('source', 'start');
  editor.transact((tr) => {
    const { $from } = tr.selection;
    tr.setSelection(TextSelection.create(tr.doc, $from.start(), $from.end()));
  });

  return selectedFragmentToHTML(editor.prosemirrorView, editor);
};

const pastedContent = (
  editor: ReturnType<typeof createEditor>,
  html: string,
  raw?: boolean,
) => {
  editor.setTextCursorPosition('target', 'start');
  editor.pasteHTML(html, raw);

  return editor.getBlock('target')?.content;
};

describe('InterlinkingLinkInlineContent in the clipboard', () => {
  beforeEach(() => {
    // jsdom has no ClipboardEvent, ProseMirror creates one to paste HTML
    vi.stubGlobal('ClipboardEvent', class extends Event {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    editors.splice(0).forEach((editor) => editor._tiptapEditor.destroy());
  });

  it('is pasted back as an interlink, not as a plain link', () => {
    const editor = createEditor();
    const { clipboardHTML } = copySourceText(editor);

    // The props of the interlink are kept off the link of its external HTML
    const interlink = new DOMParser()
      .parseFromString(clipboardHTML, 'text/html')
      .querySelector('[data-inline-content-type="interlinkingLinkInline"]');
    expect(interlink?.tagName).toBe('SPAN');
    expect(interlink?.querySelector('a')?.getAttribute('href')).toBe(DOC_URL);

    // The HTML BlockNote pastes or drops from its own editors
    expect(pastedContent(editor, clipboardHTML, true)).toEqual([
      { type: 'text', text: 'See ', styles: {} },
      {
        type: 'interlinkingLinkInline',
        props: expect.objectContaining({ docId: DOC_ID, blockId: 'block-1' }),
      },
      { type: 'text', text: ' here', styles: {} },
    ]);
  });

  it('is a plain link to the doc for other apps', () => {
    const { externalHTML, markdown } = copySourceText(createEditor());

    const link = new DOMParser()
      .parseFromString(externalHTML, 'text/html')
      .querySelector('a');

    expect(link?.getAttribute('href')).toBe(DOC_URL);
    expect(link?.textContent).toBe('My doc');
    expect(markdown).toContain(`[My doc](${DOC_URL})`);
  });

  it('keeps a pasted HTML link to a doc as a plain link', () => {
    const editor = createEditor();

    expect(pastedContent(editor, `<a href="${DOC_URL}">My doc</a>`)).toEqual([
      {
        type: 'link',
        href: DOC_URL,
        content: [{ type: 'text', text: 'My doc', styles: {} }],
      },
    ]);
  });

  it('keeps a pasted HTML link to another host as a plain link', () => {
    const editor = createEditor();

    expect(
      pastedContent(editor, '<a href="https://example.com/">Example</a>'),
    ).toEqual([
      {
        type: 'link',
        href: 'https://example.com/',
        content: [{ type: 'text', text: 'Example', styles: {} }],
      },
    ]);
  });
});
