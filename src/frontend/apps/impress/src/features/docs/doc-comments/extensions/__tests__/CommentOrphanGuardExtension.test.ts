import { BlockNoteEditor } from '@blocknote/core';
import { CommentsExtension } from '@blocknote/core/comments';
import { withCollaboration } from '@blocknote/core/yjs';
import { waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { DocsThreadStore } from '../../api/DocsThreadStore';
import { DocsThreadStoreAuth } from '../../api/DocsThreadStoreAuth';
import { CommentOrphanGuardExtension } from '../CommentOrphanGuardExtension';

const FRAGMENT = 'document-store';
const DOC_ID = 'test-doc-id';
const THREAD_ID = 'thread-1';
const THREADS_URL = `http://test.jest/api/v1.0/documents/${DOC_ID}/threads/`;

const serverThread = {
  id: THREAD_ID,
  created_at: '2025-12-04T08:10:47.976364Z',
  updated_at: '2025-12-04T08:10:47.976377Z',
  comments: [
    {
      id: 'comment-1',
      user: { full_name: 'Test User' },
      body: { type: 'doc', content: [] },
      created_at: '2025-12-04T08:10:47.976364Z',
      updated_at: '2025-12-04T08:10:47.976364Z',
      reactions: [],
      metadata: {},
      abilities: {},
    },
  ],
  resolved: false,
  metadata: {},
  abilities: {},
};

const editors: BlockNoteEditor[] = [];

const createEditor = (
  ydoc: Y.Doc,
  { withGuard = true, canSee = true } = {},
) => {
  const threadStore = new DocsThreadStore(
    DOC_ID,
    undefined,
    new DocsThreadStoreAuth('user', canSee, 0),
    ydoc,
  );
  const editor = BlockNoteEditor.create(
    withCollaboration({
      collaboration: {
        fragment: ydoc.getXmlFragment(FRAGMENT),
        user: { name: 'user', color: '#000000' },
        provider: undefined,
      },
      extensions: [
        CommentsExtension({ threadStore, resolveUsers: async () => [] }),
        ...(withGuard ? [CommentOrphanGuardExtension({ threadStore })] : []),
      ],
    }),
  );
  editor.mount(document.createElement('div'));
  editors.push(editor);

  return { editor, threadStore };
};

const orphanFlags = (editor: BlockNoteEditor) => {
  const flags: boolean[] = [];
  editor.prosemirrorState.doc.descendants((node) => {
    node.marks
      .filter((mark) => mark.type.name === 'comment')
      .forEach((mark) => flags.push(mark.attrs.orphan === true));
  });

  return flags;
};

/**
 * A document holding "plain **bold** plain" under one comment, as a client
 * receives it from the server.
 */
const createCommentedDoc = async () => {
  fetchMock.get(THREADS_URL, [serverThread], { name: 'threads' });

  const source = new Y.Doc();
  const { editor, threadStore } = createEditor(source);
  await waitFor(() => expect(threadStore.areThreadsLoaded).toBe(true));

  editor.replaceBlocks(editor.document, [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'plain ', styles: {} },
        { type: 'text', text: 'bold', styles: { bold: true } },
        { type: 'text', text: ' plain', styles: {} },
      ],
    },
  ]);
  editor._tiptapEditor
    .chain()
    .selectAll()
    .setMark('comment', { orphan: false, threadId: THREAD_ID })
    .run();
  expect(orphanFlags(editor)).toEqual([false, false, false]);

  const loaded = new Y.Doc();
  Y.applyUpdate(loaded, Y.encodeStateAsUpdate(source));
  fetchMock.removeRoute('threads');

  return loaded;
};

/**
 * Lets the store emit its first state (a `setTimeout`) and the editor answer
 * it.
 */
const flushTimers = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('CommentOrphanGuardExtension', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  afterEach(() => {
    editors.splice(0).forEach((editor) => editor._tiptapEditor.destroy());
    fetchMock.hardReset();
  });

  it('writes nothing to Yjs while the threads are loading', async () => {
    const ydoc = await createCommentedDoc();
    let answer: (threads: unknown[]) => void = () => {};
    fetchMock.get(
      THREADS_URL,
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    let updates = 0;
    ydoc.on('update', () => {
      updates += 1;
    });

    const { editor, threadStore } = createEditor(ydoc);
    await flushTimers();

    expect(threadStore.areThreadsLoaded).toBe(false);
    expect(orphanFlags(editor)).toEqual([false, false, false]);
    expect(updates).toBe(0);

    answer([serverThread]);
    await waitFor(() => expect(threadStore.areThreadsLoaded).toBe(true));
    await flushTimers();

    expect(orphanFlags(editor)).toEqual([false, false, false]);
    expect(updates).toBe(0);
  });

  it('flags the comments of a missing thread once the threads are loaded', async () => {
    const ydoc = await createCommentedDoc();
    fetchMock.get(THREADS_URL, []);

    const { editor, threadStore } = createEditor(ydoc);
    await waitFor(() => expect(threadStore.areThreadsLoaded).toBe(true));

    await waitFor(() =>
      expect(orphanFlags(editor)).toEqual([true, true, true]),
    );
  });

  it('keeps the comments when the user cannot see the threads', async () => {
    const ydoc = await createCommentedDoc();

    const { editor } = createEditor(ydoc, { canSee: false });
    await flushTimers();

    expect(orphanFlags(editor)).toEqual([false, false, false]);
  });

  it('lets BlockNote flag every comment on load without the guard', async () => {
    const ydoc = await createCommentedDoc();
    fetchMock.get(THREADS_URL, new Promise(() => {}));

    const { editor } = createEditor(ydoc, { withGuard: false });
    await flushTimers();

    expect(orphanFlags(editor)).toEqual([true, true, true]);
  });
});
