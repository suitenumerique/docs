import { combineByGroup } from '@blocknote/core';
import { filterSuggestionItems } from '@blocknote/core/extensions';
import { getDiagramSlashMenuItems } from '@blocknote/diagram-block';
import { getMathSlashMenuItems } from '@blocknote/math-block';
import {
  DefaultReactSuggestionItem,
  SuggestionMenuController,
  getDefaultReactSlashMenuItems,
  getPageBreakReactSlashMenuItems,
  useBlockNoteEditor,
  useDictionary,
} from '@blocknote/react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useConfig } from '@/core/config/api';

import {
  DocsBlockSchema,
  DocsInlineContentSchema,
  DocsStyleSchema,
} from '../types';

import BlockNoteAI from './AI';
import {
  getCalloutReactSlashMenuItems,
  getDocChildrenReactSlashMenuItems,
  getPdfReactSlashMenuItems,
} from './custom-blocks';
import {
  getLinksGroupTitle,
  useGetInterlinkingMenuItems,
} from './custom-inline-content';
import XLMultiColumn from './xl-multi-column';

const getMultiColumnSlashMenuItems =
  XLMultiColumn?.getMultiColumnSlashMenuItems;

const getAISlashMenuItems = BlockNoteAI?.getAISlashMenuItems;

export const BlockNoteSuggestionMenu = ({
  aiAllowed,
}: {
  aiAllowed: boolean;
}) => {
  const editor = useBlockNoteEditor<
    DocsBlockSchema,
    DocsInlineContentSchema,
    DocsStyleSchema
  >();
  const { t } = useTranslation();
  const { data: conf } = useConfig();
  // On unless the instance turns it off
  const isPageBreakEnabled =
    conf?.FRONTEND_PAGE_BREAK_FEATURE_ENABLED !== false;
  const dictionaryDate = useDictionary();
  const basicBlocksName = dictionaryDate.slash_menu.page_break.group;
  const fileBlocksName = dictionaryDate.slash_menu.file.group;

  const getInterlinkingMenuItems = useGetInterlinkingMenuItems();

  const getSlashMenuItems = useMemo(() => {
    // We insert it after the "Code Block" item to have the interlinking block displayed after the basic blocks
    const defaultMenu = getDefaultReactSlashMenuItems(editor).filter(
      (item) =>
        !/^(toggle_)?heading_[4-6]$/.test(
          (item as DefaultReactSuggestionItem & { key: string }).key,
        ),
    );

    const combinedMenu = combineByGroup(
      defaultMenu,
      // The block stays in the schema: docs that already have one keep it
      isPageBreakEnabled ? getPageBreakReactSlashMenuItems(editor) : [],
      getMultiColumnSlashMenuItems?.(editor) || [],
      getPdfReactSlashMenuItems(editor, t, fileBlocksName),
      getCalloutReactSlashMenuItems(editor, t, basicBlocksName),
      getMathSlashMenuItems(editor),
      getDiagramSlashMenuItems(editor),
      aiAllowed && getAISlashMenuItems ? getAISlashMenuItems(editor) : [],
    );

    const index = combinedMenu.findIndex(
      (item) =>
        (item as DefaultReactSuggestionItem & { key: string })?.key ===
        'callout',
    );

    const newSlashMenuItems = [
      ...combinedMenu.slice(0, index + 1),
      ...getInterlinkingMenuItems(editor, t),
      ...getDocChildrenReactSlashMenuItems(editor, t, getLinksGroupTitle(t)),
      ...combinedMenu.slice(index + 1),
    ];

    return async (query: string) =>
      Promise.resolve(filterSuggestionItems(newSlashMenuItems, query));
  }, [
    editor,
    t,
    fileBlocksName,
    basicBlocksName,
    aiAllowed,
    isPageBreakEnabled,
    getInterlinkingMenuItems,
  ]);

  return (
    <SuggestionMenuController
      triggerCharacter="/"
      getItems={getSlashMenuItems}
    />
  );
};
