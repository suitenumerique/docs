import { FormattingToolbarExtension } from '@blocknote/core/extensions';
import { useCallback, useEffect, useState } from 'react';

import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';

export const useFindReplace = (editor: DocsBlockNoteEditor | undefined) => {
  const [query, setQueryState] = useState('');
  const [replacement, setReplacementState] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isSupported =
    typeof editor?._tiptapEditor.commands.clearSearch === 'function';
  const tiptapEditor = isSupported ? editor?._tiptapEditor : undefined;

  const syncFromStorage = useCallback(() => {
    if (!tiptapEditor) {
      return;
    }

    const { results, currentIndex } = tiptapEditor.storage.findAndReplace;
    setMatchCount(results.length);
    setActiveIndex(currentIndex ?? -1);
  }, [tiptapEditor]);

  // The extension only calls ProseMirror's tr.scrollIntoView(), which doesn't
  // reliably reach the active match through BlockNote's scroll container, so
  // we scroll to it manually instead.
  const scrollActiveIntoView = useCallback(() => {
    if (!tiptapEditor) {
      return;
    }

    const { results, currentIndex } = tiptapEditor.storage.findAndReplace;
    const match = currentIndex !== null ? results[currentIndex] : undefined;
    if (!match) {
      return;
    }

    const { view } = tiptapEditor;
    const domInfo = view.domAtPos(match.from);
    const el =
      domInfo.node.nodeType === 1
        ? (domInfo.node as HTMLElement)
        : domInfo.node.parentElement;

    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [tiptapEditor]);

  // Navigating/replacing matches moves the real editor selection, which
  // triggers BlockNote's formatting toolbar. Force it closed since it isn't
  // relevant while using find & replace.
  const hideFormattingToolbar = useCallback(() => {
    editor?.getExtension(FormattingToolbarExtension)?.store.setState(false);
  }, [editor]);

  // Reset the extension's state when the panel opens and subscribe to
  // transactions to keep match count/active index in sync while it's open.
  useEffect(() => {
    if (!tiptapEditor) {
      return;
    }

    tiptapEditor?.commands.clearSearch();
    tiptapEditor?.commands.setReplaceTerm('');
    syncFromStorage();

    tiptapEditor.on('transaction', syncFromStorage);

    return () => {
      tiptapEditor.off('transaction', syncFromStorage);
      tiptapEditor?.commands.clearSearch();
    };
  }, [tiptapEditor, syncFromStorage]);

  const setQuery = useCallback(
    (value: string) => {
      setQueryState(value);
      tiptapEditor?.commands.setSearchTerm(value);
      requestAnimationFrame(scrollActiveIntoView);
    },
    [tiptapEditor, scrollActiveIntoView],
  );

  const setReplacement = useCallback(
    (value: string) => {
      setReplacementState(value);
      tiptapEditor?.commands.setReplaceTerm(value);
    },
    [tiptapEditor],
  );

  // The extension's first next/previous only selects the result already
  // shown as current; the counter displays it, so step once more to move.
  const goToResult = useCallback(
    (direction: 'next' | 'previous') => {
      if (!tiptapEditor) {
        return;
      }

      const storage = tiptapEditor.storage.findAndReplace;
      const { searchTerm, currentIndex } = storage;
      const step = () =>
        direction === 'next'
          ? tiptapEditor.commands.goToNextResult()
          : tiptapEditor.commands.goToPreviousResult();

      step();
      if (
        storage.searchTerm === searchTerm &&
        storage.currentIndex === currentIndex &&
        storage.results.length > 1
      ) {
        step();
      }

      hideFormattingToolbar();
      scrollActiveIntoView();
    },
    [tiptapEditor, scrollActiveIntoView, hideFormattingToolbar],
  );

  const goToNext = useCallback(() => goToResult('next'), [goToResult]);

  const goToPrevious = useCallback(() => goToResult('previous'), [goToResult]);

  const replaceCurrent = useCallback(() => {
    tiptapEditor?.commands.replace();
    hideFormattingToolbar();
    requestAnimationFrame(scrollActiveIntoView);
  }, [tiptapEditor, scrollActiveIntoView, hideFormattingToolbar]);

  const replaceAll = useCallback(() => {
    tiptapEditor?.commands.replaceAll();
  }, [tiptapEditor]);

  return {
    isSupported,
    query,
    setQuery,
    replacement,
    setReplacement,
    matchCount,
    activeIndex,
    goToNext,
    goToPrevious,
    replaceCurrent,
    replaceAll,
  };
};
