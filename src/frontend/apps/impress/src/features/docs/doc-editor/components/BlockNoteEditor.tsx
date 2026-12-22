import { syntaxHighlighter } from '@blocknote/code-block';
import {
  BlockNoteSchema,
  type ExtensionFactoryInstance,
  type UserStore,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  withPageBreak,
} from '@blocknote/core';
import { CommentsExtension } from '@blocknote/core/comments';
import * as localesBN from '@blocknote/core/locales';
import { withCollaboration } from '@blocknote/core/y';
import {
  createReactDiagramBlockSpec,
  locales as diagramLocales,
} from '@blocknote/diagram-block';
import { BlockNoteView } from '@blocknote/mantine';
import '@blocknote/mantine/style.css';
import {
  createReactInlineMathSpec,
  createReactMathBlockSpec,
  locales as mathLocales,
} from '@blocknote/math-block';
import '@blocknote/math-block/style.css';
import {
  FloatingComposerController,
  FloatingThreadController,
  ReactAudioBlock,
  ReactImageBlock,
  ReactVideoBlock,
  ThreadsSidebar,
  useCreateBlockNote,
} from '@blocknote/react';
import { FindAndReplace } from '@tiptap/extension-find-and-replace';
import { WebsocketProvider } from '@y/websocket';
import * as Y from '@y/y';
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { Box } from '@/components';
import { useConfig } from '@/core';
import { useCunninghamTheme } from '@/cunningham';
import {
  CommentsLoadingGuardExtension,
  DocsCommentsStyle,
  InlineNodeCommentsAttributeExtension,
  InlineNodeCommentsExtension,
  useCommentSidebarStore,
  useComments,
  useOpenCommentAnchor,
} from '@/docs/doc-comments';
import { DocsFindReplaceStyle } from '@/docs/doc-find-replace/styles';
import { type Doc } from '@/docs/doc-management/types';
import { avatarUrlFromName, useAuth } from '@/features/auth';
import {
  ANONYMOUS_USER_ID,
  NEUTRAL_PALETTE,
  createPaletteAssigner,
  paletteColors,
  userColorForeground,
  userColorsForId,
} from '@/features/auth/userColors';
import { useRightPanelStore } from '@/features/right-panel/stores/useRightPanelStore';
import { useAnalytics } from '@/libs/Analytics';

import { authorOnlyAttribution } from '../authorOnlyAttribution';
import { AI_FEATURE_FLAG, DEFAULT_LOCALE } from '../conf';
import {
  useHeadings,
  useScrollToBlockAnchor,
  useShortcuts,
  useUploadFile,
  useUploadStatus,
} from '../hook';
import { useEditorStore } from '../stores';
import { DocsEditorStyle } from '../styles';
import { type DocsBlockNoteEditor } from '../types';

import BlockNoteAI from './AI';
import { BlockNoteSuggestionMenu } from './BlockNoteSuggestionMenu';
import { BlockNoteToolbar } from './BlockNoteToolBar/BlockNoteToolbar';
import { DocsSideMenu } from './DocsSideMenu/DocsSideMenu';
import { commentEditorSchema } from './commentEditorSchema';
import {
  CalloutBlock,
  DocChildrenBlock,
  PdfBlock,
  UploadLoaderBlock,
} from './custom-blocks';
const AIMenu = BlockNoteAI?.AIMenu;
const AIMenuController = BlockNoteAI?.AIMenuController;
const useAI = BlockNoteAI?.useAI;
const localesBNAI = BlockNoteAI?.localesAI || {};
import { createSafeCodeBlockSpec } from './custom-blocks/CodeBlock';
import {
  InterlinkingLinkInlineContent,
  MentionSearchInlineContent,
  UserMentionInlineContent,
  getPastedDocInterlink,
  insertPastedDocInterlink,
} from './custom-inline-content';
import XLMultiColumn from './xl-multi-column';

const localesBNMultiColumn = XLMultiColumn?.locales;
const withMultiColumn = XLMultiColumn?.withMultiColumn;

const baseBlockNoteSchema = withPageBreak(
  BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      audio: ReactAudioBlock(),
      image: ReactImageBlock(),
      video: ReactVideoBlock(),
      callout: CalloutBlock(),
      codeBlock: createSafeCodeBlockSpec(),
      diagram: createReactDiagramBlockSpec(),
      docChildren: DocChildrenBlock(),
      mathBlock: createReactMathBlockSpec(),
      pdf: PdfBlock(),
      uploadLoader: UploadLoaderBlock(),
    },
    inlineContentSpecs: {
      ...defaultInlineContentSpecs,
      interlinkingLinkInline: InterlinkingLinkInlineContent,
      mentionSearchInline: MentionSearchInlineContent,
      userMentionInline: UserMentionInlineContent,
      math: createReactInlineMathSpec(),
    },
  }),
);

export const blockNoteSchema = (withMultiColumn?.(baseBlockNoteSchema) ||
  baseBlockNoteSchema) as typeof baseBlockNoteSchema;

/**
 * Let each block pick its direction from its own text, so Hebrew or Arabic
 * paragraphs read and align right-to-left next to left-to-right ones.
 */
export const blockNoteDomAttributes = {
  blockContent: { dir: 'auto' },
};

interface BlockNoteEditorProps {
  doc: Doc;
  provider: WebsocketProvider;
}

export const BlockNoteEditor = ({ doc, provider }: BlockNoteEditorProps) => {
  const { user } = useAuth();
  const { setEditor } = useEditorStore();
  const { themeTokens } = useCunninghamTheme();
  const refEditorContainer = useRef<HTMLDivElement>(null);

  const { i18n, t } = useTranslation();
  const langLocalesBN =
    !i18n.resolvedLanguage || !(i18n.resolvedLanguage in localesBN)
      ? DEFAULT_LOCALE
      : i18n.resolvedLanguage;
  const langLocalesBNMultiColumn =
    !i18n.resolvedLanguage ||
    !localesBNMultiColumn ||
    !(i18n.resolvedLanguage in localesBNMultiColumn)
      ? DEFAULT_LOCALE
      : i18n.resolvedLanguage;
  const langLocalesBNAI =
    !i18n.resolvedLanguage || !(i18n.resolvedLanguage in localesBNAI)
      ? DEFAULT_LOCALE
      : i18n.resolvedLanguage;
  // The math and diagram blocks ship the same set of locales.
  const langLocalesBNMathDiagram =
    !i18n.resolvedLanguage || !(i18n.resolvedLanguage in mathLocales)
      ? DEFAULT_LOCALE
      : i18n.resolvedLanguage;

  const { uploadFile } = useUploadFile(doc.id);
  const conf = useConfig().data;
  const { isFeatureFlagActivated } = useAnalytics();
  const aiBlockNoteAllowed = !!(
    conf?.AI_FEATURE_ENABLED &&
    conf?.AI_FEATURE_BLOCKNOTE_ENABLED &&
    isFeatureFlagActivated(AI_FEATURE_FLAG) &&
    doc.abilities?.ai_proxy
  );
  const aiExtension = useAI?.(doc.id, aiBlockNoteAllowed);

  const collabName = user?.full_name || user?.email;
  const cursorName =
    collabName ||
    t('Anonymous', {
      description: 'Display name of a user without a known name',
    });
  const showCursorLabels: 'always' | 'activity' | (string & {}) = 'activity';
  // The cursors are coloured in the order this viewer sees them appear
  const cursorPaletteOf = useMemo(createPaletteAssigner, []);

  // Comments
  const canSeeComment = doc.abilities.comment;
  const showComments = canSeeComment; // Determine if comments should be visible in the UI
  const { resolveUsers, threadStore } = useComments(
    doc.id,
    canSeeComment,
    user,
  );

  // Comment sidebar
  const { threadsSidebarTarget, filter: threadsSidebarFilter } =
    useCommentSidebarStore();
  const { activePanel, isPanelOpen } = useRightPanelStore();
  const isCommentSideBarOpen = isPanelOpen && activePanel === 'comments';

  const currentUserAvatarUrl = useMemo(() => {
    if (canSeeComment) {
      return avatarUrlFromName(
        collabName,
        themeTokens?.font?.families?.base,
        user?.id ?? ANONYMOUS_USER_ID,
      );
    }
  }, [canSeeComment, collabName, themeTokens?.font?.families?.base, user?.id]);

  const editor: DocsBlockNoteEditor = useCreateBlockNote(
    withCollaboration({
      collaboration: {
        provider: { awareness: provider.awareness },
        fragment: provider.doc.get('document-store'),
        user: {
          id: user?.id ?? ANONYMOUS_USER_ID,
          name: cursorName,
          color: userColorsForId(user?.id ?? ANONYMOUS_USER_ID).color,
        },
        /**
         * We render the cursor with a custom element to:
         * - fix rendering issue with the default cursor
         * - hide the cursor when anonymous users
         */
        renderCursor: (user) => {
          const cursorElement = document.createElement('span');
          // Coloured here, not with the colour the other client sends, so
          // that the cursors seen together never look alike. The clients
          // before the history send no id: their name stands for it.
          const color = paletteColors(
            user.id === ANONYMOUS_USER_ID
              ? NEUTRAL_PALETTE
              : cursorPaletteOf(user.id ?? user.name),
            useCunninghamTheme.getState().colorsTokens,
          ).colorSolid;

          cursorElement.classList.add('collaboration-cursor-custom__base');
          const caretElement = document.createElement('span');
          caretElement.classList.add('collaboration-cursor-custom__caret');
          caretElement.setAttribute('spellcheck', `false`);
          caretElement.setAttribute('style', `background-color: ${color}`);

          if (showCursorLabels === 'always') {
            cursorElement.setAttribute('data-active', '');
          }

          const labelElement = document.createElement('span');

          labelElement.classList.add('collaboration-cursor-custom__label');
          labelElement.setAttribute('spellcheck', `false`);
          // Keep the name out of the dir="auto" detection of the block
          labelElement.setAttribute('dir', 'auto');
          labelElement.setAttribute(
            'style',
            `background-color: ${color};border: 1px solid ${color};color: ${userColorForeground(color)};`,
          );
          labelElement.insertBefore(document.createTextNode(user.name), null);

          caretElement.insertBefore(labelElement, null);

          cursorElement.insertBefore(document.createTextNode('\u2060'), null); // Non-breaking space
          cursorElement.insertBefore(caretElement, null);
          cursorElement.insertBefore(document.createTextNode('\u2060'), null); // Non-breaking space

          return cursorElement;
        },
        showCursorLabels: showCursorLabels as 'always' | 'activity',
      },
      dropCursor: {
        color: 'var(--c--contextuals--background--semantic--brand--tertiary)',
      },
      dictionary: {
        ...localesBN[langLocalesBN as keyof typeof localesBN],
        math: mathLocales[langLocalesBNMathDiagram as keyof typeof mathLocales],
        diagram:
          diagramLocales[
            langLocalesBNMathDiagram as keyof typeof diagramLocales
          ],
        ...(localesBNMultiColumn && {
          multi_column:
            localesBNMultiColumn[
              langLocalesBNMultiColumn as keyof typeof localesBNMultiColumn
            ],
          ai: localesBNAI?.[langLocalesBNAI as keyof typeof localesBNAI],
        }),
      },
      pasteHandler: ({ event, editor: pasteEditor, defaultPasteHandler }) => {
        // Get clipboard data
        const blocknoteData = event.clipboardData?.getData('blocknote/html');

        /**
         * When pasting comments, the data-bn-thread-id
         * attribute is present in the clipboard data.
         * This indicates that the pasted content contains comments.
         * But if the content with comments comes from another document,
         * it will create orphaned comments that are not linked to this document
         * and create errors.
         * To avoid this, we refresh the threads to ensure that only comments
         * relevant to the current document are displayed.
         */
        if (blocknoteData && blocknoteData.includes('data-bn-thread-id')) {
          void threadStore.refreshThreads();
        }

        /**
         * When pasting a bare link to a doc on this same domain, turn it
         * into an interlink instead of a plain link, so it benefits from
         * the title-sync and navigation behaviour of the interlinking system.
         * Pasted on a selected text, the interlink replaces it and keeps it
         * as its label.
         */
        const pastedInterlink = getPastedDocInterlink(
          event,
          pasteEditor as DocsBlockNoteEditor,
        );
        if (pastedInterlink?.docId) {
          insertPastedDocInterlink(
            pasteEditor as DocsBlockNoteEditor,
            pastedInterlink,
          );
          return true;
        }

        return defaultPasteHandler();
      },
      extensions: [
        // Highlights the source of code blocks and of the math / diagram
        // blocks' editable LaTeX / Mermaid popups.
        syntaxHighlighter,
        CommentsExtension({
          threadStore,
          resolveUsers,
          schema: commentEditorSchema,
        }),
        CommentsLoadingGuardExtension({ threadStore }),
        InlineNodeCommentsExtension(),
        ...(aiExtension ? [aiExtension] : []),
      ],
      _tiptapOptions: {
        extensions: [
          FindAndReplace.configure({
            injectCSS: false,
          }),
        ],
      },
      visualMedia: {
        image: {
          maxWidth: 760,
        },
      },
      tables: {
        splitCells: true,
        cellBackgroundColor: true,
        cellTextColor: true,
        headers: true,
      },
      setIdAttribute: true,
      uploadFile,
      schema: blockNoteSchema,
      domAttributes: blockNoteDomAttributes,
    }),
    [
      aiExtension,
      cursorName,
      langLocalesBN,
      langLocalesBNMultiColumn,
      langLocalesBNAI,
      langLocalesBNMathDiagram,
      provider,
      uploadFile,
      threadStore,
      resolveUsers,
    ],
  );

  useHeadings(editor);

  useShortcuts(editor, refEditorContainer.current);

  useUploadStatus(editor);

  useScrollToBlockAnchor(editor);

  useOpenCommentAnchor(editor, threadStore, showComments);

  useEffect(() => {
    setEditor(editor);

    return () => {
      setEditor(undefined);
    };
  }, [setEditor, editor]);

  return (
    <Box ref={refEditorContainer} $height="100%">
      <DocsEditorStyle />
      <DocsCommentsStyle
        canSeeComment={canSeeComment}
        currentUserAvatarUrl={currentUserAvatarUrl}
      />
      <DocsFindReplaceStyle />
      <BlockNoteView
        className="--docs--main-editor"
        editor={editor}
        formattingToolbar={false}
        slashMenu={false}
        sideMenu={false}
        theme="light"
        comments={false}
        aria-label={t('Document editor', {
          description: 'Accessible name of the editor area',
        })}
        // To not clipped the floating part in the editor area
        portalElements={{ default: 'body' }}
      >
        {aiBlockNoteAllowed && AIMenuController && AIMenu && (
          <AIMenuController aiMenu={AIMenu} />
        )}
        <BlockNoteSuggestionMenu aiAllowed={aiBlockNoteAllowed} />
        <BlockNoteToolbar aiAllowed={aiBlockNoteAllowed} />
        <DocsSideMenu />
        {showComments && <FloatingComposerController />}
        {showComments && !isCommentSideBarOpen && <FloatingThreadController />}
        {threadsSidebarTarget &&
          createPortal(
            <ThreadsSidebar
              filter={threadsSidebarFilter}
              sort="recent-activity"
            />,
            threadsSidebarTarget,
          )}
      </BlockNoteView>
    </Box>
  );
};

interface UseBlockNoteReaderProps {
  initialContent: Y.Node;
  /** Resolves the author ids of the attributions shown by the reader. */
  resolveUsers?: UserStore;
  extensions?: ExtensionFactoryInstance[];
}

/**
 * A read-only editor on a Yjs fragment, without any provider: a document the
 * user may only read, or a past version of it.
 *
 * Without the comments, which the version history does not show: their
 * marks are left out of the schema rather than checked and rewritten on each
 * version shown, which froze and crashed it. Without the mark, @y/prosemirror
 * takes them off the fragment the reader is bound to. The legacy
 * `commentMarks` attribute stays in the schema: a comparison changing it froze
 * the history.
 */
export const useBlockNoteReader = ({
  initialContent,
  resolveUsers,
  extensions,
}: UseBlockNoteReaderProps) => {
  const { i18n } = useTranslation();
  const langLocalesBN =
    !i18n.resolvedLanguage || !(i18n.resolvedLanguage in localesBN)
      ? DEFAULT_LOCALE
      : i18n.resolvedLanguage;

  return useCreateBlockNote(
    withCollaboration({
      collaboration: {
        fragment: initialContent,
        user: {
          id: '',
          name: '',
          color: '',
        },
        provider: undefined,
        resolveUsers,
      },
      dictionary: {
        ...localesBN[langLocalesBN as keyof typeof localesBN],
        suggestion_changes: authorOnlyAttribution(
          localesBN[langLocalesBN as keyof typeof localesBN].suggestion_changes,
        ),
      },
      setIdAttribute: true,
      schema: blockNoteSchema,
      domAttributes: blockNoteDomAttributes,
      extensions: [
        InlineNodeCommentsAttributeExtension(),
        ...(extensions ?? []),
      ],
    }),
    [initialContent, resolveUsers, extensions, langLocalesBN],
  );
};

interface BlockNoteReaderViewProps {
  editor: DocsBlockNoteEditor;
  isMainEditor?: boolean;
}

export const BlockNoteReaderView = ({
  editor,
  isMainEditor = true,
}: BlockNoteReaderViewProps) => {
  const { setEditor } = useEditorStore();

  useEffect(() => {
    if (!isMainEditor) {
      return;
    }

    setEditor(editor);

    return () => {
      setEditor(undefined);
    };
  }, [setEditor, editor, isMainEditor]);

  useHeadings(editor);

  useScrollToBlockAnchor(editor);

  return (
    <Box>
      <DocsEditorStyle />
      <DocsCommentsStyle canSeeComment={false} />
      <BlockNoteView
        className="--docs--main-editor"
        editor={editor}
        editable={false}
        theme="light"
        formattingToolbar={false}
        slashMenu={false}
        comments={false}
      >
        <BlockNoteToolbar aiAllowed={false} />
      </BlockNoteView>
    </Box>
  );
};

interface BlockNoteReaderProps {
  docId: Doc['id'];
  initialContent: Y.Node;
}

/**
 * A read-only editor on the live document. It keeps the comments: without
 * their mark, they would be taken off the live document of the reader.
 */
export const BlockNoteReader = ({
  docId,
  initialContent,
}: BlockNoteReaderProps) => {
  const { user } = useAuth();
  const { threadStore } = useComments(docId, false, user);
  const extensions = useMemo(
    () => [
      CommentsExtension({
        threadStore,
        resolveUsers: async () => {
          return Promise.resolve([]);
        },
      }),
    ],
    [threadStore],
  );
  const editor = useBlockNoteReader({ initialContent, extensions });

  return <BlockNoteReaderView editor={editor} />;
};
