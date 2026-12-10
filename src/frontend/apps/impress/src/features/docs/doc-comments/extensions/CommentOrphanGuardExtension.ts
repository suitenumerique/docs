import { ExtensionOptions, createExtension } from '@blocknote/core';
import { Plugin, PluginKey, Transaction } from '@tiptap/pm/state';
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform';

const COMMENT_MARK = 'comment';

const PLUGIN_KEY = new PluginKey('docs-comment-orphan-guard');

/**
 * True for the transaction BlockNote dispatches to flag comment marks as
 * orphan: nothing but comment mark steps, at least one adding an orphan.
 */
export const isOrphaningTransaction = (tr: Transaction) => {
  let orphans = false;

  const onlyCommentMarks = tr.steps.every((step) => {
    if (!(step instanceof AddMarkStep || step instanceof RemoveMarkStep)) {
      return false;
    }
    if (step.mark.type.name !== COMMENT_MARK) {
      return false;
    }
    orphans ||= step instanceof AddMarkStep && step.mark.attrs.orphan === true;

    return true;
  });

  return onlyCommentMarks && orphans;
};

/**
 * BlockNote flags as orphan every comment mark whose thread is missing from
 * the thread store, and it does so as soon as the editor is mounted. Our
 * threads come from the API after the document, so each client was flagging
 * every comment as orphan on load, then restoring them once the threads were
 * there. Both changes are written to Yjs: when several clients load the
 * document together they collide, and parts of a comment lose their mark for
 * good.
 *
 * The orphan flags are refused as long as the threads are unknown.
 */
export const CommentOrphanGuardExtension = createExtension(
  ({
    options,
  }: ExtensionOptions<{ threadStore: { areThreadsLoaded: boolean } }>) => ({
    key: 'commentOrphanGuard',
    prosemirrorPlugins: [
      new Plugin({
        key: PLUGIN_KEY,
        filterTransaction: (tr) =>
          options.threadStore.areThreadsLoaded || !isOrphaningTransaction(tr),
      }),
    ],
  }),
);
