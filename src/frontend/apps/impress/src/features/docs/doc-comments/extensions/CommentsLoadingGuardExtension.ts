import { type ExtensionOptions, createExtension } from '@blocknote/core';
import { Plugin, PluginKey, Transaction } from '@tiptap/pm/state';
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform';

import { type DocsThreadStore } from '../api/DocsThreadStore';

const COMMENT_MARK = 'comment';

const PLUGIN_KEY = new PluginKey('docs-comments-loading-guard');

/** A transaction only turning comments orphan, as BlockNote's sync does. */
const onlyOrphansComments = (tr: Transaction) =>
  tr.steps.length > 0 &&
  tr.steps.every(
    (step) =>
      (step instanceof AddMarkStep || step instanceof RemoveMarkStep) &&
      step.mark.type.name === COMMENT_MARK,
  ) &&
  tr.steps.some(
    (step) => step instanceof AddMarkStep && step.mark.attrs.orphan === true,
  );

/**
 * BlockNote marks a comment orphan when the thread store does not hold its
 * thread, and checks it as soon as the editor mounts, before the threads are
 * fetched. Every comment of the document was turned orphan, then back once
 * the threads arrived: two writes at each visit, each one a new version of
 * the history, identical to the previous one.
 *
 * The changes coming from Yjs are never dropped (`addToHistory: false`):
 * the sync binding would fight to put them back.
 */
export const CommentsLoadingGuardExtension = createExtension(
  ({
    options: { threadStore },
  }: ExtensionOptions<{ threadStore: DocsThreadStore }>) => ({
    key: 'commentsLoadingGuard',
    prosemirrorPlugins: [
      new Plugin({
        key: PLUGIN_KEY,
        filterTransaction: (tr) =>
          threadStore.hasLoadedThreads ||
          tr.getMeta('addToHistory') === false ||
          !onlyOrphansComments(tr),
      }),
    ],
  }),
);
