import { BlockNoteEditor } from '@blocknote/core';
import {
  CommentsExtension,
  DefaultThreadStoreAuth,
} from '@blocknote/core/comments';
import { YjsThreadStore, withCollaboration } from '@blocknote/core/y';
import { Awareness } from '@y/protocols/awareness';
import * as Y from '@y/y';
import { afterEach, describe, expect, it } from 'vitest';

import { blockNoteSchema } from '@/docs/doc-editor/components/BlockNoteEditor';

import { type DocsThreadStore } from '../../api/DocsThreadStore';
import { CommentsLoadingGuardExtension } from '../CommentsLoadingGuardExtension';

const FRAGMENT = 'document-store';

/**
 * A thread store knowing no thread until its threads are loaded, which emits
 * them once subscribed, as `DocsThreadStore` does.
 */
class LoadingThreadStore extends YjsThreadStore {
  public hasLoadedThreads = false;

  public getThreads() {
    return this.hasLoadedThreads ? super.getThreads() : new Map();
  }

  public subscribe(
    cb: (threads: ReturnType<YjsThreadStore['getThreads']>) => void,
  ) {
    setTimeout(() => cb(this.getThreads()), 0);
    return super.subscribe(cb);
  }
}

const editors: BlockNoteEditor<any, any, any>[] = [];

afterEach(() => {
  editors.splice(0).forEach((editor) => editor._tiptapEditor.destroy());
});

const createThreadStore = () =>
  new LoadingThreadStore(
    'user',
    new Y.Doc().get('threads'),
    new DefaultThreadStoreAuth('user', 'editor'),
  );

const createEditor = (ydoc: Y.Doc, threadStore: LoadingThreadStore) => {
  const editor = BlockNoteEditor.create(
    withCollaboration({
      schema: blockNoteSchema,
      collaboration: {
        fragment: ydoc.get(FRAGMENT),
        user: { name: 'user', color: '#000000' },
        provider: { awareness: new Awareness(ydoc) } as never,
      },
      extensions: [
        CommentsExtension({ threadStore, resolveUsers: async () => [] }),
        CommentsLoadingGuardExtension({
          threadStore: threadStore as unknown as DocsThreadStore,
        }),
      ],
    }),
  );
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor.mount(element);
  editors.push(editor);
  return editor;
};

/** A document holding a commented paragraph, as stored by yhub. */
const commentedDoc = (threadId: string, orphan = false) => {
  const ydoc = new Y.Doc();
  const store = createThreadStore();
  store.hasLoadedThreads = true;
  const editor = createEditor(ydoc, store);
  editor.replaceBlocks(editor.document, [
    { type: 'paragraph', content: 'Commented' },
  ]);
  editor.transact((tr) => {
    tr.addMark(
      1,
      tr.doc.content.size - 1,
      editor.pmSchema.mark('comment', { threadId, orphan }),
    );
  });
  return ydoc;
};

const commentsOf = (editor: BlockNoteEditor<any, any, any>) => {
  const comments: unknown[] = [];
  editor.prosemirrorState.doc.descendants((node) => {
    node.marks
      .filter((mark) => mark.type.name === 'comment')
      .forEach((mark) => comments.push(mark.attrs));
  });
  return comments;
};

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('CommentsLoadingGuardExtension', () => {
  it('writes nothing while the threads are not loaded', async () => {
    const threadStore = createThreadStore();
    const { id: threadId } = await threadStore.createThread({
      initialComment: { body: [] },
    });
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(commentedDoc(threadId)));
    let updates = 0;
    ydoc.on('update', () => {
      updates += 1;
    });

    const editor = createEditor(ydoc, threadStore);
    await nextTick();

    expect(updates).toBe(0);
    expect(commentsOf(editor)).toEqual([{ threadId, orphan: false }]);

    // once loaded, a thread really gone turns its comments orphan
    threadStore.hasLoadedThreads = true;
    await threadStore.resolveThread({ threadId });

    expect(commentsOf(editor)).toEqual([{ threadId, orphan: true }]);
  });

  it('applies a comment turned orphan by a collaborator', async () => {
    const remote = commentedDoc('thread-1', true);
    const ydoc = new Y.Doc();
    const editor = createEditor(ydoc, createThreadStore());

    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote));
    await nextTick();

    expect(commentsOf(editor)).toEqual([
      { threadId: 'thread-1', orphan: true },
    ]);
  });
});
