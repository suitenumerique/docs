import {
  Button,
  Modal,
  ModalSize,
  TreeViewMoveModeEnum,
  VariantType,
  useModal,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createGlobalStyle, css } from 'styled-components';
import { useDebouncedCallback } from 'use-debounce';

import { Box, ButtonCloseModal, Text } from '@/components';
import { QuickSearch } from '@/components/quick-search';
import { Doc, Role, useMoveDoc, useTrans } from '@/docs/doc-management';
import { DocSearchContent } from '@/docs/doc-search';
import { KEY_DOC_TREE, useDocTree } from '@/docs/doc-tree/api/useDocTree';
import { useTreeContextOrNull } from '@/docs/doc-tree/utils';
import {
  DocsGridItemDate,
  DocsGridItemTitle,
} from '@/docs/docs-grid/components/DocsGridItem';
import { useResponsiveStore } from '@/stores';

const AlertModalRequestAccess = dynamic(
  () =>
    import('@/docs/doc-share/components/AlertModalRequestAccess').then(
      (mod) => ({ default: mod.AlertModalRequestAccess }),
    ),
  { ssr: false },
);

const ModalConfirmationMoveDoc = dynamic(
  () =>
    import('./ModalConfimationMoveDoc').then((mod) => ({
      default: mod.ModalConfirmationMoveDoc,
    })),
  { ssr: false },
);

export const DocMoveModalStyle = createGlobalStyle`
  .c__modal--full .c__modal__scroller {
    height: 100dvh;
  }

  .c__modal--full .c__modal__content {
    flex-grow: 0;
  }

  .c__modal--full .c__modal__footer {
    flex-shrink: 0;
  }

  .c__modal__scroller:has(.quick-search-container){
    display: flex;
    flex-direction: column;

    .quick-search-container [cmdk-list] {
      overflow-y: auto;
    }

    &:has(.quick-search-container) > div.c__modal__title {
      padding-top: var(--c--globals--spacings--sm);
      padding-bottom: var(--c--globals--spacings--xs);
      padding-inline: var(--c--globals--spacings--base);
    }
    .c__modal__footer {
      margin-top: 0rem;
      border-top: 1px solid var(--c--contextuals--border--surface--primary);
    }
    .quick-search-input {
      padding: var(--c--globals--spacings--xxs) var(--c--globals--spacings--base);
    }
    .quick-search-container [cmdk-item] {
      border-radius: 4px;
    }
    .quick-search-container [cmdk-item][data-selected='true'] {
      background: var(--c--contextuals--background--semantic--contextual--primary);
    }
  }
`;

type DocMoveModalGlobalProps = {
  doc: Doc;
  isOpen: boolean;
  onClose: () => void;
  onAfterMove?: () => void;
};

export const DocMoveModal = ({
  doc,
  isOpen,
  onClose,
  onAfterMove,
}: DocMoveModalGlobalProps) => {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [docSelected, setDocSelected] = useState<Doc>();
  const { untitledDocument } = useTrans();
  const docTargetTitle = docSelected?.title || untitledDocument;
  const modalConfirmation = useModal();
  const modalRequest = useModal();
  const { mutateAsync: moveDoc } = useMoveDoc();
  const [search, setSearch] = useState('');
  const { isDesktop, isTablet, isMobile } = useResponsiveStore();
  const isModal = (isDesktop || isTablet) && !isMobile;
  const handleInputSearch = useDebouncedCallback(setSearch, 700);
  const { toast } = useToastProvider();

  const searchInTree = !doc.abilities.move_to_another_tree;
  // Only a document page has a tree, elsewhere (e.g. the grid) we fetch it.
  const treeRootId = useTreeContextOrNull<Doc>()?.root?.id;
  const { data: fetchedTree } = useDocTree(
    { docId: doc.id },
    {
      enabled: searchInTree && !treeRootId,
      queryKey: [KEY_DOC_TREE, { id: doc.id }],
    },
  );
  const rootId = treeRootId ?? fetchedTree?.id;

  const handleSelect = (docSelected: Doc) => {
    setDocSelected(docSelected);
  };

  const handleMoveDoc = async () => {
    modalConfirmation.onClose();
    if (!docSelected?.id) {
      return;
    }

    moveDoc({
      sourceDocumentId: doc.id,
      targetDocumentId: docSelected.id,
      position: TreeViewMoveModeEnum.FIRST_CHILD,
    })
      .then(() => {
        onClose();
        onAfterMove?.();
      })
      .catch(() => {
        toast(
          t(`An error occurred while moving the document.`, {
            description: 'Toast shown when moving a document failed',
          }),
          VariantType.ERROR,
        );
      });
  };

  return (
    <>
      <DocMoveModalStyle />
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        closeOnClickOutside
        size={isModal ? ModalSize.MEDIUM : ModalSize.FULL}
        hideCloseButton
        aria-label={t('Move Modal', {
          description: 'Accessible name of the dialog to move a document',
        })}
        rightActions={
          <Box
            $direction="row-reverse"
            $padding={{ vertical: 'base', horizontal: 'md' }}
            $gap="small"
          >
            <Button
              aria-label={t('Move the document to the selected location', {
                description:
                  'Accessible name of the button confirming the move',
              })}
              variant="primary"
              fullWidth
              onClick={() => {
                if (!docSelected?.abilities.move) {
                  modalRequest.open();
                  return;
                }

                if (doc.nb_accesses_direct > 1) {
                  modalConfirmation.open();
                  return;
                }

                void handleMoveDoc();
              }}
              disabled={!docSelected}
            >
              {t('Move here', {
                description:
                  'Button to move the document to the selected parent',
              })}
            </Button>
            <Button
              aria-label={t('Cancel the move', {
                description:
                  'Accessible name of the button cancelling the move',
              })}
              variant="secondary"
              fullWidth
              onClick={onClose}
            >
              {t('Cancel', {
                description: 'Button to dismiss a dialog without confirming',
              })}
            </Button>
          </Box>
        }
        title={
          <>
            <Text as="h2" $margin="0" $size="s" $align="flex-start">
              {t('Choose a new parent doc', {
                description: 'Heading of the dialog to move a document',
              })}
            </Text>
            <Box $position="absolute" $css="top: 8px; right: 8px;">
              <ButtonCloseModal
                aria-label={t('Close the move modal', {
                  description:
                    'Accessible name of the button closing the move dialog',
                })}
                onClick={onClose}
              />
            </Box>
          </>
        }
      >
        <Box
          $direction="column"
          $justify="space-between"
          className="--docs--doc-move-modal"
          onKeyDown={(e) => {
            // Close modal on Escape
            if (e.key === 'Escape') {
              onClose();
              return;
            }
            // Prevent keyboard events from bubbling to parent components (e.g., drag and drop)
            e.stopPropagation();
          }}
        >
          <QuickSearch
            label={t('Search for a doc...', {
              description:
                'Label and placeholder of the doc search in the move dialog',
            })}
            placeholder={t('Search for a doc...', {
              description:
                'Label and placeholder of the doc search in the move dialog',
            })}
            loading={loading}
            onFilter={handleInputSearch}
          >
            <Box
              $padding={{ horizontal: 'md', top: 'base' }}
              // TODO: DOM feature badly made - find a way to not calculate the height of the modal
              $height={isModal ? 'min(60dvh, 350px)' : 'calc(100dvh - 180px)'}
            >
              <Box>
                <DocSearchContent
                  groupName={
                    search
                      ? t('Search results', {
                          description:
                            'Accessible name or heading of the list of search results',
                        })
                      : t('All docs', {
                          description:
                            'Group title listing every doc the user can access',
                        })
                  }
                  search={search}
                  filter={searchInTree ? 'current' : 'all'}
                  filterResults={(docResults) =>
                    // The id catches the document itself when the cached `doc`
                    // and the search result disagree on `path`; the prefix
                    // catches every descendant.
                    docResults.id !== doc.id &&
                    !docResults.path.startsWith(doc.path)
                  }
                  parentDocId={searchInTree ? rootId : undefined}
                  onSelect={handleSelect}
                  onLoadingChange={setLoading}
                  isSearchNotMandatory
                  renderSearchElement={(docSearch) => {
                    const isSelected = docSelected?.id === docSearch.id;

                    return (
                      <Box
                        className="--docs--doc-move-modal-search-item"
                        $direction="row"
                        $align="center"
                        $justify="space-between"
                        $width="100%"
                        $gap="sm"
                        $padding="3xs"
                        $css={css`
                          background-color: ${
                            isSelected
                              ? 'var(--c--contextuals--background--semantic--brand--tertiary)'
                              : 'transparent'
                          };
                          border: 1px solid
                            ${
                              isSelected
                                ? 'var(--c--contextuals--border--semantic--brand--tertiary)'
                                : 'transparent'
                            };
                          border-radius: var(--c--globals--spacings--3xs);

                          /* Arrow key navigation highlight */
                          &[data-selected='true'] {
                            ${
                              !isSelected &&
                              `
                                background-color: var(--c--contextuals--background--semantic--contextual--primary);
                                border-color: transparent;
                              `
                            }
                          }
                        `}
                        aria-selected={isSelected}
                      >
                        <DocsGridItemTitle
                          doc={docSearch}
                          withTooltip={false}
                          breadcrumb={docSearch.parent?.title}
                        />
                        <DocsGridItemDate
                          doc={docSearch}
                          isInTrashbin={false}
                        />
                      </Box>
                    );
                  }}
                />
              </Box>
            </Box>
          </QuickSearch>
        </Box>
      </Modal>
      {modalConfirmation.isOpen && (
        <ModalConfirmationMoveDoc
          isOpen={modalConfirmation.isOpen}
          onClose={modalConfirmation.onClose}
          onConfirm={handleMoveDoc}
          targetDocumentTitle={docTargetTitle}
        />
      )}
      {modalRequest.isOpen && docSelected?.id && (
        <AlertModalRequestAccess
          docId={docSelected.id}
          isOpen={modalRequest.isOpen}
          onClose={modalRequest.onClose}
          onConfirm={() => {
            modalRequest.onClose();
            onClose();
          }}
          targetDocumentTitle={docTargetTitle}
          title={t('Move document', {
            description: 'Title of the dialog to move a document',
          })}
          // The role that gives the right to move a document into it.
          role={Role.ADMIN}
        />
      )}
    </>
  );
};
