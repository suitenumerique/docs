import { BlockNoteEditor, createExtension } from '@blocknote/core';
import {
  CommentsExtension,
  DefaultThreadStoreAuth,
} from '@blocknote/core/comments';
import {
  type VersionStorage,
  type VersioningController,
} from '@blocknote/core/extensions';
import {
  YVersioningExtension,
  YjsThreadStore,
  withCollaboration,
} from '@blocknote/core/y';
import { renderHook } from '@testing-library/react';
import { type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';

import {
  COMMENT_MARKS_PROP,
  InlineNodeCommentsExtension,
} from '@/docs/doc-comments';
import { AppWrapper } from '@/tests/utils';

import { blockNoteSchema, useBlockNoteReader } from '../BlockNoteEditor';

const FRAGMENT = 'document-store';

/** A document holding a commented paragraph, as the live editor writes it. */
const commentedDoc = () => {
  const ydoc = new Y.Doc();
  const editor = BlockNoteEditor.create(
    withCollaboration({
      schema: blockNoteSchema,
      collaboration: {
        fragment: ydoc.get(FRAGMENT),
        user: { name: 'user', color: '#000000' },
        provider: undefined,
      },
      extensions: [
        CommentsExtension({
          threadStore: new YjsThreadStore(
            'user',
            new Y.Doc().get('threads'),
            new DefaultThreadStoreAuth('user', 'editor'),
          ),
          resolveUsers: async () => [],
        }),
      ],
    }),
  );
  editor.mount(document.createElement('div'));
  editor.replaceBlocks(editor.document, [
    { type: 'paragraph', content: 'Commented' },
  ]);
  editor.transact((tr) => {
    tr.addMark(
      1,
      tr.doc.content.size - 1,
      editor.pmSchema.mark('comment', { threadId: 'thread-1', orphan: false }),
    );
  });
  editor._tiptapEditor.destroy();
  return ydoc;
};

/**
 * Two versions of a mention holding the legacy `commentMarks` attribute, as
 * the Yjs 13 editor wrote it, whose comment mark is written again, as each
 * visit used to.
 */
const versionsOfALegacyMention = () => {
  const ydoc = new Y.Doc();
  const editor = BlockNoteEditor.create(
    withCollaboration({
      schema: blockNoteSchema,
      collaboration: {
        fragment: ydoc.get(FRAGMENT),
        user: { name: 'user', color: '#000000' },
        provider: undefined,
      },
      extensions: [
        CommentsExtension({
          threadStore: new YjsThreadStore(
            'user',
            new Y.Doc().get('threads'),
            new DefaultThreadStoreAuth('user', 'editor'),
          ),
          resolveUsers: async () => [],
        }),
        InlineNodeCommentsExtension(),
      ],
    }),
  );
  editor.mount(document.createElement('div'));
  editor.replaceBlocks(editor.document, [
    {
      type: 'paragraph',
      content: [
        { type: 'userMentionInline', props: { userId: 'u1', fullName: 'A' } },
      ],
    },
  ]);
  const onMention = (
    change: (tr: Transaction, pos: number, node: PMNode) => void,
  ) =>
    editor.transact((tr) =>
      tr.doc.descendants((node, pos) => {
        if (node.type.name === 'userMentionInline') {
          change(tr, pos, node);
        }
      }),
    );
  const comment = (orphan: boolean) =>
    editor.pmSchema.mark('comment', { threadId: 'thread-1', orphan });

  // Written, then cleared: Yjs keeps the attribute, valued null
  onMention((tr, pos) =>
    tr.setNodeAttribute(pos, COMMENT_MARKS_PROP, '[{"threadId":"thread-1"}]'),
  );
  onMention((tr, pos) => tr.setNodeAttribute(pos, COMMENT_MARKS_PROP, null));
  onMention((tr, pos) => tr.addNodeMark(pos, comment(false)));
  const before = Y.encodeStateAsUpdateV2(ydoc);
  onMention((tr, pos) => tr.addNodeMark(pos, comment(true)));
  const after = Y.encodeStateAsUpdateV2(ydoc);
  editor._tiptapEditor.destroy();

  // What the collaboration server answers: the changes between the two
  const beforeDoc = new Y.Doc();
  Y.applyUpdateV2(beforeDoc, before);
  const changes = Y.createContentMap(
    Y.createIdMapFromIdSet(
      Y.diffIdSet(
        Y.createInsertSetFromStructStore(ydoc.store, false),
        Y.createInsertSetFromStructStore(beforeDoc.store, false),
      ),
      [],
    ),
    Y.createIdMapFromIdSet(
      Y.diffIdSet(
        Y.createDeleteSetFromStructStore(ydoc.store),
        Y.createDeleteSetFromStructStore(beforeDoc.store),
      ),
      [],
    ),
  );

  return { ydoc, before, after, changes };
};

// Far above what showing a version dispatches
const SYNC_TRANSACTIONS_LIMIT = 200;

/** Fails a sync binding correcting the document forever, rather than hang. */
const LoopGuard = () => {
  let syncTransactions = 0;
  return createExtension(() => ({
    key: 'loopGuard',
    prosemirrorPlugins: [
      new Plugin({
        filterTransaction: (tr) => {
          if (tr.getMeta('y-sync-transaction') != null) {
            syncTransactions += 1;
            if (syncTransactions > SYNC_TRANSACTIONS_LIMIT) {
              throw new Error('The sync binding never settles');
            }
          }
          return true;
        },
      }),
    ],
  }))();
};

describe('useBlockNoteReader', () => {
  it('shows a commented text without its comment', () => {
    const ydoc = commentedDoc();

    const { result } = renderHook(
      () => useBlockNoteReader({ initialContent: ydoc.get(FRAGMENT) }),
      { wrapper: AppWrapper },
    );
    const editor = result.current;
    editor.mount(document.createElement('div'));

    expect(editor.pmSchema.marks.comment).toBeUndefined();
    expect(editor.prosemirrorState.doc.textContent).toBe('Commented');
    editor._tiptapEditor.destroy();
  });

  it('compares the versions of a mention holding legacy comment marks', async () => {
    const { ydoc, before, after, changes } = versionsOfALegacyMention();
    const storage: VersionStorage<Uint8Array, Y.ContentMap> = {
      showCurrentVersion: false,
      list: () =>
        Promise.resolve({
          ok: true,
          value: {
            snapshots: [
              { id: 'after', createdAt: 2 },
              { id: 'before', createdAt: 1 },
            ],
          },
        }),
      getContent: (id) =>
        Promise.resolve({
          ok: true,
          value: id === 'before' ? before : after,
        }),
      getAttributions: () => Promise.resolve({ ok: true, value: changes }),
    };
    const extensions = [YVersioningExtension({ storage }), LoopGuard()];

    const { result } = renderHook(
      () =>
        useBlockNoteReader({ initialContent: ydoc.get(FRAGMENT), extensions }),
      { wrapper: AppWrapper },
    );
    const editor = result.current;
    editor.mount(document.createElement('div'));
    const controller = editor.getExtension<VersioningController>('versioning')!;
    controller.open();
    await controller.list();

    expect(
      await controller.select(
        { type: 'snapshot', id: 'after' },
        { compareTo: 'before' },
      ),
    ).toEqual({ status: 'done' });

    controller.close();
    editor._tiptapEditor.destroy();
  });
});
