import {
  Button,
  ButtonProps,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuOption,
  MenuItemSeparator,
  VariantType,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import { Present } from '@gouvfr-lasuite/ui-components/icons';
import { announce } from '@react-aria/live-announcer';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { ReactNode, memo, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Box } from '@/components/Box';
import { Text } from '@/components/Text';
import { useConfig } from '@/core/config/api';
import { useEditorStore } from '@/docs/doc-editor/stores/useEditorStore';
import { getWordCount } from '@/docs/doc-editor/utils';
import { printDocumentWithStyles } from '@/docs/doc-export/utils_print';
import { useDuplicatedDoc } from '@/docs/doc-management/components/ConfirmationDuplicateModal';
import { usePresenterStore } from '@/docs/doc-presenter/stores';
import { useDetachDoc } from '@/docs/doc-tree/api/useDetach';
import {
  addToNumchildInTree,
  deleteDocFromTreeAfterNavigate,
  useTreeContextOrNull,
} from '@/docs/doc-tree/utils';
import {
  useCreateDocAccessRequest,
  useDocAccessRequests,
} from '@/docs/doc-share/api/useDocAccessRequest';
import { useAuth } from '@/features/auth';
import ContentCopyIcon from '@/icons/copy.svg';
import DocMoveInIcon from '@/icons/doc-move-in.svg';
import DocMoveOutIcon from '@/icons/doc-move-out.svg';
import DownloadIcon from '@/icons/download.svg';
import HistoryIcon from '@/icons/history.svg';
import LeaveIcon from '@/icons/leave.svg';
import LinkIcon from '@/icons/link.svg';
import MoreIcon from '@/icons/more_horiz.svg';
import PrintIcon from '@/icons/print.svg';
import SharedIcon from '@/icons/shared.svg';
import StarSlashIcon from '@/icons/star-slash.svg';
import StarIcon from '@/icons/star.svg';
import DeleteIcon from '@/icons/trash.svg';
import { useAnalytics } from '@/libs/Analytics';
import { useFocusStore, useResponsiveStore } from '@/stores';
import { isMacOS } from '@/utils/userAgent';

import {
  KEY_DOC,
  KEY_LIST_DOC,
  KEY_LIST_FAVORITE_DOC,
  useCreateFavoriteDoc,
  useDeleteFavoriteDoc,
} from '../api';
import { useCopyDocLink, useTrans } from '../hooks';
import { Doc, Role } from '../types';

const DUPLICATE_WITH_CHILDREN_FEATURE_FLAG = 'duplicate_with_children';

const ConfirmationDuplicateModal = dynamic(
  () =>
    import('@/docs/doc-management/components/ConfirmationDuplicateModal').then(
      (mod) => ({
        default: mod.ConfirmationDuplicateModal,
      }),
    ),
  { ssr: false },
);

const DocMoveModal = dynamic(
  () =>
    import('@/docs/doc-management/components/DocMoveModal').then((mod) => ({
      default: mod.DocMoveModal,
    })),
  { ssr: false },
);

const ModalRemoveDoc = dynamic(
  () =>
    import('@/docs/doc-management/components/ModalRemoveDoc').then((mod) => ({
      default: mod.ModalRemoveDoc,
    })),
  { ssr: false },
);

const ModalSelectVersion = dynamic(
  () =>
    import('@/docs/doc-versioning/components/ModalSelectVersion').then(
      (mod) => ({ default: mod.ModalSelectVersion }),
    ),
  { ssr: false },
);

const DocShareModal = dynamic(
  () =>
    import('@/docs/doc-share/components/DocShareModal').then((mod) => ({
      default: mod.DocShareModal,
    })),
  { ssr: false },
);

const ConfirmationLeaveModal = dynamic(
  () =>
    import('@/docs/doc-share/components/ConfirmationLeaveModal').then(
      (mod) => ({
        default: mod.ConfirmationLeaveModal,
      }),
    ),
  { ssr: false },
);

const ModalExport = dynamic(
  () =>
    import('@/docs/doc-export/components/ModalExport').then((mod) => ({
      default: mod.ModalExport,
    })),
  { ssr: false },
);

/**
 * We widen the type of `DropdownMenuOption.label` to accept
 * `ReactNode` instead of just `string`.
 * @todo Widen the label type in the ui-kit package itself.
 * This is a temporary workaround until the ui-kit package is updated.
 */
type MenuOptionWithNodeLabel = Omit<DropdownMenuOption, 'label'> & {
  label: ReactNode;
};
type DropdownMenuItemWithNodeLabel =
  MenuOptionWithNodeLabel | MenuItemSeparator;

interface DocToolBoxProps {
  doc: Doc;
  isCurrentDoc: boolean;
  buttonProps?: ButtonProps;
  onOpenChange?: (isOpen: boolean) => void;
  optionsDefault?: DropdownMenuItem[];
}

const DocToolBoxComponent = ({
  buttonProps,
  doc,
  isCurrentDoc,
  onOpenChange,
  optionsDefault,
}: DocToolBoxProps) => {
  const { t } = useTranslation();
  const { untitledDocument } = useTrans();
  const treeContext = useTreeContextOrNull<Doc | null>();
  const router = useRouter();
  const isTopParent = !treeContext || doc.id === treeContext?.root?.id; // it can be a child but not for the current user
  const { authenticated } = useAuth();
  const [openDropdown, setOpenDropdown] = useState(false);
  const [isModalDuplicateOpen, setIsModalDuplicateOpen] = useState(false);
  const [isModalRemoveOpen, setIsModalRemoveOpen] = useState(false);
  const [isModalExportOpen, setIsModalExportOpen] = useState(false);
  const [isModalShareOpen, setIsModalShareOpen] = useState(false);
  const [isModalHistoryOpen, setIsModalHistoryOpen] = useState(false);
  const [isModalLeaveOpen, setIsModalLeaveOpen] = useState(false);
  const [isModalMoveOpen, setIsModalMoveOpen] = useState(false);
  const { onClick: onButtonClick, ...buttonPropsLeft } = buttonProps || {};
  const { isFeatureFlagActivated } = useAnalytics();
  const { data: conf } = useConfig();
  const duplicateWithChildrenAllowed = !!(
    isFeatureFlagActivated(DUPLICATE_WITH_CHILDREN_FEATURE_FLAG) &&
    conf?.DUPLICATE_CHILDREN_FEATURE_ENABLED &&
    doc.numchild
  );

  const editor = useEditorStore((state) => state.editor);
  const wordCountLabel = useMemo(() => {
    if (openDropdown && isCurrentDoc && editor) {
      return t('Word count: {{count}} words', {
        count: getWordCount(editor),
        description:
          'In the document options menu, showing the number of words in the document.',
      });
    }
  }, [editor, isCurrentDoc, openDropdown, t]);

  useEffect(() => {
    if (wordCountLabel) {
      announce(wordCountLabel, 'polite');
    }
  }, [wordCountLabel]);

  // The modals are rendered here: they keep the toolbox "open" for its parent
  // until they close, across the menu closing as one of them opens.
  const isModalOpen =
    isModalDuplicateOpen ||
    isModalRemoveOpen ||
    isModalExportOpen ||
    isModalShareOpen ||
    isModalHistoryOpen ||
    isModalLeaveOpen ||
    isModalMoveOpen;
  useEffect(() => {
    onOpenChange?.(openDropdown || isModalOpen);
  }, [openDropdown, isModalOpen, onOpenChange]);

  const { mutate: detachDoc } = useDetachDoc();

  const restoreFocus = useFocusStore((state) => state.restoreFocus);
  const addLastFocus = useFocusStore((state) => state.addLastFocus);
  const isMobile = useResponsiveStore((state) => state.isMobile);
  const copyDocLink = useCopyDocLink(doc.id);
  const { toast } = useToastProvider();
  const { mutate: createAccessRequest } = useCreateDocAccessRequest({
    onSuccess: () => {
      toast(
        t('Access request sent successfully.', {
          description: 'Toast shown after requesting access',
        }),
        VariantType.SUCCESS,
        { duration: 3000 },
      );
    },
    onError: () => {
      toast(
        t('Error while requesting access.', {
          description: 'Toast shown when requesting access failed',
        }),
        VariantType.ERROR,
        { duration: 4000 },
      );
    },
  });
  // Non-members cannot see the members: no Share entry for them, only a
  // deliberate "Request to join" instead of a reflex access request.
  const isNonMember =
    authenticated && !doc.abilities.accesses_view && !doc.deleted_at;
  // Same state as ButtonAccessRequest: for a non-member the list only
  // contains their own request, so a pending one disables re-requesting.
  // A failed submission adds nothing, so the entry stays enabled.
  // Only fetch once the menu opens: every toolbox on the page would
  // otherwise spend the shared ask-for-access throttle quota.
  const { data: accessRequests, isLoading: isLoadingAccessRequests } =
    useDocAccessRequests(
      { docId: doc.id, page: 1 },
      { enabled: isNonMember && openDropdown },
    );
  const hasRequestedAccess = !!accessRequests?.results.length;
  const openPresenter = usePresenterStore((state) => state.open);
  const { mutate: duplicateDoc } = useDuplicatedDoc({
    doc,
    treeContext,
    isCurrentDoc,
  });

  const removeFavoriteDoc = useDeleteFavoriteDoc({
    listInvalidQueries: [KEY_LIST_DOC, KEY_DOC, KEY_LIST_FAVORITE_DOC],
  });
  const makeFavoriteDoc = useCreateFavoriteDoc({
    listInvalidQueries: [KEY_LIST_DOC, KEY_DOC, KEY_LIST_FAVORITE_DOC],
  });

  const options: DropdownMenuItemWithNodeLabel[] = [
    {
      label: t('Copy link', {
        description: 'Dropdown menu item to copy the document link',
      }),
      icon: <LinkIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        copyDocLink();
        restoreFocus();
      },
    },
    {
      label: t('Share', {
        description: 'Dropdown menu item to share the document',
      }),
      icon: <SharedIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        setIsModalShareOpen(true);
      },
      isHidden: !authenticated || Boolean(doc.deleted_at) || isNonMember,
      showSeparator: isCurrentDoc,
    },
    {
      label: t('Request to join', {
        description: 'Dropdown menu item to request to join the document',
      }),
      icon: <SharedIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        createAccessRequest({ docId: doc.id, role: Role.EDITOR });
        restoreFocus();
      },
      isHidden: !isNonMember,
      isDisabled: hasRequestedAccess || isLoadingAccessRequests,
      showSeparator: isCurrentDoc,
    },
    {
      label: (
        <Box $direction="row" $gap="xxs">
          <Text>
            {t('Present', {
              description:
                'Dropdown menu item to open the document in presentation mode',
            })}
          </Text>
          <Text
            $variation="tertiary"
            $size="xs"
            $css={`
              opacity: 0;
              transition: opacity 0.2s;
              .c__dropdown-menu-item:hover &,
              .c__dropdown-menu-item[data-focused] & {
                opacity: 1;
              }
            `}
          >
            {isMacOS
              ? t('Cmd+Alt+P', {
                  description:
                    'Dropdown menu item to open the document in presentation mode, macOS shortcut',
                })
              : t('Ctrl+Alt+P', {
                  description:
                    'Dropdown menu item to open the document in presentation mode, Windows/Linux shortcut',
                })}
          </Text>
        </Box>
      ),
      icon: <Present width={18} height={18} aria-hidden="true" />,
      callback: () => {
        openPresenter(0);
      },
      isHidden: Boolean(doc.deleted_at) || isMobile || !isCurrentDoc,
      testId: `docs-actions-present-${doc.id}`,
    },
    {
      label: t('Download', {
        description: 'Dropdown menu item to download the document',
      }),
      icon: <DownloadIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        setIsModalExportOpen(true);
      },
      isHidden: !isCurrentDoc,
    },
    {
      label: t('Print', {
        description: 'Dropdown menu item to print the document',
      }),
      icon: <PrintIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        printDocumentWithStyles();
      },
      isHidden: !isCurrentDoc,
    },
    { type: 'separator' },
    {
      label: doc.is_favorite
        ? t('Unstar', {
            description: 'Menu action to remove a document from favorites',
          })
        : t('Star', {
            description: 'Menu action to add a document to favorites',
          }),
      icon: doc.is_favorite ? (
        <StarSlashIcon width={18} height={18} aria-hidden="true" />
      ) : (
        <StarIcon width={18} height={18} aria-hidden="true" />
      ),
      callback: () => {
        if (doc.is_favorite) {
          removeFavoriteDoc.mutate({ id: doc.id });
        } else {
          makeFavoriteDoc.mutate({ id: doc.id });
        }

        restoreFocus();
      },
      isHidden: !doc.abilities.favorite,
      testId: `docs-actions-${doc.is_favorite ? 'unstar' : 'star'}-${doc.id}`,
    },
    {
      label: t('Duplicate', {
        description: 'Dropdown menu item to duplicate the document',
      }),
      icon: <ContentCopyIcon width={18} height={18} aria-hidden="true" />,
      isDisabled: !doc.abilities.duplicate,
      callback: () => {
        if (duplicateWithChildrenAllowed) {
          setIsModalDuplicateOpen(true);
        } else {
          duplicateDoc({
            docId: doc.id,
            canSave: doc.abilities.partial_update,
            with_descendants: duplicateWithChildrenAllowed,
          });
        }
      },
      isHidden: !doc.abilities.duplicate,
    },
    {
      label: t('Move to my docs', {
        description: "Menu action to move a document into the user's own docs",
      }),
      isHidden: isTopParent || !doc.abilities.move_to_another_tree,
      icon: <DocMoveOutIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        if (!treeContext?.root) {
          return;
        }

        detachDoc(
          { documentId: doc.id, rootId: treeContext.root.id },
          {
            onSuccess: () => {
              if (treeContext.root) {
                treeContext.treeData.setSelectedNode(treeContext.root);
                deleteDocFromTreeAfterNavigate(
                  treeContext,
                  doc.id,
                  router.push(`/docs/${treeContext.root.id}`),
                );
              }
            },
          },
        );
      },
    },
    {
      label: t('Move into a doc', {
        description: 'Menu action to move a document under another doc',
      }),
      icon: <DocMoveInIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        setIsModalMoveOpen(true);
      },
      // A root document can only go to another tree.
      isHidden:
        !doc.abilities.move ||
        (doc.depth === 1 && !doc.abilities.move_to_another_tree),
    },
    { type: 'separator' },
    {
      label: t('History', {
        description: 'Dropdown menu item to view the document history',
      }),
      icon: <HistoryIcon width={18} height={18} aria-hidden="true" />,
      isDisabled: !doc.abilities.versions_list,
      callback: () => {
        setIsModalHistoryOpen(true);
      },
      isHidden: isMobile || !doc.abilities.versions_list || !isCurrentDoc,
      showSeparator: true,
    },
    {
      label: t('Leave', {
        description: 'Dropdown menu item to leave the document',
      }),
      icon: <LeaveIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        setIsModalLeaveOpen(true);
      },
      /**
       * A user can only leave a top parent because we cannot
       * leave a child if the parent is not left.
       * ⚠️ This doc can still be a child for other users.
       * Unauthenticated visitors also cannot leave.
       * A deleted document cannot be left either. `abilities.leave`
       * cannot tell it: it is also false for owners and admins, who
       * leave through the member flow of the modal.
       */
      isHidden: !isTopParent || !authenticated || Boolean(doc.deleted_at),
    },
    {
      label: t('Delete', {
        description: 'Dropdown menu item to delete the document',
      }),
      icon: <DeleteIcon width={18} height={18} aria-hidden="true" />,
      callback: () => {
        setIsModalRemoveOpen(true);
      },
      isHidden: !doc.abilities.destroy,
      showSeparator: isCurrentDoc,
    },
  ];

  return (
    <>
      <DropdownMenu
        options={(optionsDefault ?? options) as DropdownMenuItem[]}
        isOpen={openDropdown}
        shouldCloseOnInteractOutside={() => true}
        onOpenChange={setOpenDropdown}
        bottomMessage={
          wordCountLabel && <Text $variation="tertiary">{wordCountLabel}</Text>
        }
      >
        <Button
          aria-label={t('Open the document options: {{title}}', {
            description: 'Accessible name of the document actions menu button',
            title: doc.title || untitledDocument,
          })}
          // `DropdownMenu` does not use React Aria's MenuTrigger, so nothing
          // else exposes this button as a menu button.
          aria-haspopup="menu"
          aria-expanded={openDropdown}
          size="small"
          icon={<MoreIcon width={24} height={24} aria-hidden="true" />}
          color="neutral"
          variant="tertiary"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            const isOpen = !openDropdown;
            setOpenDropdown(isOpen);
            onOpenChange?.(isOpen);
            addLastFocus(e.currentTarget);
            onButtonClick?.(
              e as React.MouseEvent<HTMLButtonElement, MouseEvent>,
            );
          }}
          {...buttonPropsLeft}
        />
      </DropdownMenu>

      {isModalExportOpen && (
        <ModalExport
          onClose={() => {
            setIsModalExportOpen(false);
            restoreFocus();
          }}
          doc={doc}
        />
      )}
      {isModalRemoveOpen && (
        <ModalRemoveDoc
          onClose={() => {
            setIsModalRemoveOpen(false);
            restoreFocus();
          }}
          doc={doc}
          onSuccess={() => {
            const parentId =
              treeContext?.treeData.getParentId(doc.id) ||
              treeContext?.root?.id;

            if (isTopParent && isCurrentDoc) {
              void router.push(`/`);
            } else if (parentId) {
              // In place: `updateNode` would bring back the doc deleted below
              addToNumchildInTree(treeContext, String(parentId), -1, {
                keepFocus: true,
              });
              deleteDocFromTreeAfterNavigate(
                treeContext,
                doc.id,
                router.push(`/docs/${parentId}`),
              );
            }
          }}
        />
      )}
      {isModalDuplicateOpen && (
        <ConfirmationDuplicateModal
          onClose={() => {
            setIsModalDuplicateOpen(false);
            restoreFocus();
          }}
          doc={doc}
          treeContext={treeContext}
        />
      )}
      {isModalHistoryOpen && (
        <ModalSelectVersion
          onClose={() => {
            setIsModalHistoryOpen(false);
            restoreFocus();
          }}
          doc={doc}
        />
      )}
      {isModalShareOpen && (
        <DocShareModal
          onClose={() => {
            setIsModalShareOpen(false);
            restoreFocus();
          }}
          doc={doc}
          isRootDoc={isTopParent}
        />
      )}
      {isModalLeaveOpen && (
        <ConfirmationLeaveModal
          onClose={() => {
            setIsModalLeaveOpen(false);
            restoreFocus();
          }}
          doc={doc}
        />
      )}
      {isModalMoveOpen && (
        <DocMoveModal
          doc={doc}
          onClose={() => {
            setIsModalMoveOpen(false);
            restoreFocus();
          }}
          isOpen={isModalMoveOpen}
          onAfterMove={() => treeContext?.setRoot(null)}
        />
      )}
    </>
  );
};

export const DocToolBox = memo(DocToolBoxComponent);
