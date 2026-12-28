import {
  BlockNoteEditor,
  BlockNoteSchema,
  createInlineContentSpec,
  defaultInlineContentSpecs,
} from '@blocknote/core';
import {
  CommentsExtension,
  DefaultThreadStoreAuth,
} from '@blocknote/core/comments';
import { YjsThreadStore, withCollaboration } from '@blocknote/core/y';
import { createReactInlineMathSpec } from '@blocknote/math-block';
import { Node } from '@tiptap/pm/model';
import { yUndoPluginKey } from '@y/prosemirror';
import * as Y from '@y/y';
import { afterEach, describe, expect, it } from 'vitest';

import {
  COMMENT_MARKS_PROP,
  InlineNodeCommentsExtension,
} from '../InlineNodeCommentsExtension';

const FRAGMENT = 'document-store';

// An inline node without content, named as a doc link to get the attribute.
const ATOM = 'interlinkingLinkInline';

const atomSpec = createInlineContentSpec(
  {
    type: ATOM,
    propSchema: {},
    content: 'none',
  },
  {
    render: () => ({ dom: document.createElement('span') }),
  },
);

const schema = BlockNoteSchema.create({
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    [ATOM]: atomSpec,
    math: createReactInlineMathSpec(),
  },
});

const editors: BlockNoteEditor<any, any, any>[] = [];

afterEach(() => {
  editors.splice(0).forEach((editor) => editor._tiptapEditor.destroy());
});

const createThreadStore = () =>
  new YjsThreadStore(
    'user',
    new Y.Doc().get('threads'),
    new DefaultThreadStoreAuth('user', 'editor'),
  );

const createEditor = (
  ydoc: Y.Doc,
  threadStore: YjsThreadStore = createThreadStore(),
) => {
  const editor = BlockNoteEditor.create(
    withCollaboration({
      schema,
      collaboration: {
        fragment: ydoc.get(FRAGMENT),
        user: { name: 'user', color: '#000000' },
        provider: undefined,
      },
      extensions: [
        CommentsExtension({ threadStore, resolveUsers: async () => [] }),
        InlineNodeCommentsExtension(),
      ],
    }),
  );
  editor.mount(document.createElement('div'));
  editors.push(editor);
  return editor;
};

// A new client loading the same document from the server.
const reload = (ydoc: Y.Doc) => {
  const reloaded = new Y.Doc();
  Y.applyUpdate(reloaded, Y.encodeStateAsUpdate(ydoc));
  return reloaded;
};

const findNode = (editor: BlockNoteEditor<any, any, any>, type: string) => {
  let found: Node | undefined;
  editor.prosemirrorState.doc.descendants((node) => {
    if (!found && node.type.name === type) {
      found = node;
    }
    return !found;
  });
  if (!found) {
    throw new Error(`No ${type} node`);
  }
  return found;
};

const findYNode = (parent: Y.Node, name: string): Y.Node | undefined => {
  for (const child of parent.toArray()) {
    if (child instanceof Y.Node) {
      const found = child.name === name ? child : findYNode(child, name);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
};

const findYElement = (ydoc: Y.Doc, nodeName: string) => {
  const element = findYNode(ydoc.get(FRAGMENT), nodeName);
  if (!element) {
    throw new Error(`No ${nodeName} element`);
  }
  return element;
};

const commentsOf = (node: Node) =>
  node.marks
    .filter((mark) => mark.type.name === 'comment')
    .map((mark) => mark.attrs);

const firstParagraphRange = (editor: BlockNoteEditor<any, any, any>) => {
  let from = 0;
  let to = 0;
  editor.prosemirrorState.doc.descendants((node, pos) => {
    if (!to && node.type.name === 'paragraph') {
      from = pos + 1;
      to = pos + node.nodeSize - 1;
    }
    return !to;
  });
  return { from, to };
};

// Selects the whole first paragraph, so the comment covers the text and the
// inline nodes, as when a user selects a sentence with a doc link.
const commentFirstParagraph = (
  editor: BlockNoteEditor<any, any, any>,
  threadId: string,
) => {
  editor._tiptapEditor
    .chain()
    .setTextSelection(firstParagraphRange(editor))
    .setMark('comment', { orphan: false, threadId })
    .run();
};

const writeContent = (editor: BlockNoteEditor<any, any, any>) => {
  editor.replaceBlocks(editor.document, [
    {
      type: 'paragraph',
      content: [
        'See ',
        { type: ATOM, props: {} },
        ' and ',
        { type: 'math', content: 'x^2' },
      ],
    },
  ]);
};

const createThread = async (threadStore: YjsThreadStore) =>
  (await threadStore.createThread({ initialComment: { body: [] } })).id;

describe('InlineNodeCommentsExtension', () => {
  it('keeps the comment of an inline node after a reload', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);
    const threadId = await createThread(threadStore);

    commentFirstParagraph(editor, threadId);

    expect(commentsOf(findNode(editor, ATOM))).toEqual([
      { threadId, orphan: false },
    ]);

    const reloaded = createEditor(reload(ydoc), threadStore);

    expect(commentsOf(findNode(reloaded, ATOM))).toEqual([
      { threadId, orphan: false },
    ]);
    expect(commentsOf(findNode(reloaded, 'text'))).toEqual([
      { threadId, orphan: false },
    ]);
    expect(
      reloaded
        .getExtension(CommentsExtension)
        ?.store.state.threadPositions.has(threadId),
    ).toBe(true);
  });

  it('keeps the comment of an inline math after a reload', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);
    const threadId = await createThread(threadStore);

    commentFirstParagraph(editor, threadId);

    const reloaded = createEditor(reload(ydoc), threadStore);
    const math = findNode(reloaded, 'math');

    // The comment of an inline math is on its text, that Yjs already stores.
    expect(math.attrs).not.toHaveProperty(COMMENT_MARKS_PROP);
    expect(math.textContent).toBe('x^2');
    expect(commentsOf(math.firstChild!)).toEqual([{ threadId, orphan: false }]);
  });

  it('keeps the resolved state of the comment', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);
    const threadId = await createThread(threadStore);
    commentFirstParagraph(editor, threadId);

    await threadStore.resolveThread({ threadId });

    expect(commentsOf(findNode(editor, ATOM))).toEqual([
      { threadId, orphan: true },
    ]);

    // Without the threads, so the orphan state can only come from Yjs.
    const reloaded = createEditor(reload(ydoc));

    expect(commentsOf(findNode(reloaded, ATOM))).toEqual([
      { threadId, orphan: true },
    ]);
  });

  it('forgets the comment once removed', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);
    commentFirstParagraph(editor, await createThread(threadStore));

    editor._tiptapEditor
      .chain()
      .setTextSelection(firstParagraphRange(editor))
      .unsetMark('comment')
      .run();

    expect(findYElement(ydoc, ATOM).getAttr(COMMENT_MARKS_PROP)).toBeNull();
    expect(
      commentsOf(findNode(createEditor(reload(ydoc), threadStore), ATOM)),
    ).toEqual([]);
  });

  it('shows the comment to the collaborators', async () => {
    const ydoc = new Y.Doc();
    const peerYdoc = new Y.Doc();
    ydoc.on('update', (update: Uint8Array) => Y.applyUpdate(peerYdoc, update));
    peerYdoc.on('update', (update: Uint8Array) => Y.applyUpdate(ydoc, update));
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    const peer = createEditor(peerYdoc, threadStore);
    writeContent(editor);
    const threadId = await createThread(threadStore);

    commentFirstParagraph(editor, threadId);

    expect(commentsOf(findNode(peer, ATOM))).toEqual([
      { threadId, orphan: false },
    ]);
  });

  it('undoes and redoes the comment of an inline node', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);
    const threadId = await createThread(threadStore);
    yUndoPluginKey
      .getState(editor.prosemirrorState)
      ?.undoManager.stopCapturing();

    commentFirstParagraph(editor, threadId);
    editor.undo();

    expect(commentsOf(findNode(editor, ATOM))).toEqual([]);
    expect(commentsOf(findNode(editor, 'text'))).toEqual([]);
    expect(findYElement(ydoc, ATOM).getAttr(COMMENT_MARKS_PROP)).toBeNull();

    editor.redo();

    expect(commentsOf(findNode(editor, ATOM))).toEqual([
      { threadId, orphan: false },
    ]);
  });

  it('writes no attribute, keeps it out of the blocks and the DOM', async () => {
    const ydoc = new Y.Doc();
    const threadStore = createThreadStore();
    const editor = createEditor(ydoc, threadStore);
    writeContent(editor);

    const threadId = await createThread(threadStore);
    commentFirstParagraph(editor, threadId);

    // @y/prosemirror stores the marks: the attribute is only read
    expect(findYElement(ydoc, ATOM).getAttr(COMMENT_MARKS_PROP)).toBeNull();
    expect(JSON.stringify(editor.document)).not.toContain(COMMENT_MARKS_PROP);
    expect(editor.domElement?.innerHTML).not.toMatch(/comment-?marks/i);
  });

  it('restores a comment only kept in the attribute', () => {
    const ydoc = new Y.Doc();
    writeContent(createEditor(ydoc));
    // As stored before @y/prosemirror kept the marks of the inline nodes.
    findYElement(ydoc, ATOM).setAttr(
      COMMENT_MARKS_PROP,
      JSON.stringify([{ threadId: 'thread-1', orphan: false }]),
    );

    const editor = createEditor(reload(ydoc));

    expect(commentsOf(findNode(editor, ATOM))).toEqual([
      { threadId: 'thread-1', orphan: false },
    ]);
  });

  it('saves a restored comment as a mark, the attribute is then useless', () => {
    const ydoc = new Y.Doc();
    writeContent(createEditor(ydoc));
    findYElement(ydoc, ATOM).setAttr(
      COMMENT_MARKS_PROP,
      JSON.stringify([{ threadId: 'thread-1', orphan: false }]),
    );
    const opened = reload(ydoc);
    createEditor(opened);

    const migrated = reload(opened);
    findYElement(migrated, ATOM).deleteAttr(COMMENT_MARKS_PROP);

    expect(commentsOf(findNode(createEditor(migrated), ATOM))).toEqual([
      { threadId: 'thread-1', orphan: false },
    ]);
  });

  it.each(['{x', '{}', '[{"threadId":5}]', '[{"orphan":true}]'])(
    'ignores the invalid stored value %s',
    (value) => {
      const ydoc = new Y.Doc();
      writeContent(createEditor(ydoc));
      findYElement(ydoc, ATOM).setAttr(COMMENT_MARKS_PROP, value);

      const reloaded = reload(ydoc);
      const editor = createEditor(reloaded);

      expect(commentsOf(findNode(editor, ATOM))).toEqual([]);
      // @y/prosemirror deletes an element that it cannot build.
      expect(findYElement(reloaded, ATOM)).toBeInstanceOf(Y.Node);
    },
  );
});
