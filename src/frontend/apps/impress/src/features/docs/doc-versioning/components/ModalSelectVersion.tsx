import { Modal, ModalSize } from '@gouvfr-lasuite/ui-components';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createGlobalStyle, css } from 'styled-components';

import { Box, Text } from '@/components';
import { Doc } from '@/docs/doc-management';

import { useVersionHistory } from '../hooks/useVersionHistory';

import { DocVersionEditor } from './DocVersionEditor';
import { VersionList } from './VersionList';

const ModalConfirmationVersion = dynamic(
  () =>
    import('./ModalConfirmationVersion').then((mod) => ({
      default: mod.ModalConfirmationVersion,
    })),
  { ssr: false },
);

const NoPaddingStyle = createGlobalStyle`
  .c__modal__scroller:has(.noPadding) {
    padding: 0 !important;
  }
`;

type ModalSelectVersionProps = {
  doc: Doc;
  onClose: () => void;
};

export const ModalSelectVersion = ({
  onClose,
  doc,
}: ModalSelectVersionProps) => {
  const { t } = useTranslation();
  const history = useVersionHistory(doc);
  const [restoreVersionId, setRestoreVersionId] = useState<string>();
  const canRestore = !!doc.abilities.partial_update;
  // The right lost while confirming: the confirmation goes, for good
  if (!canRestore && restoreVersionId) {
    setRestoreVersionId(undefined);
  }

  return (
    <>
      <Modal
        isOpen
        hideCloseButton
        closeOnClickOutside={true}
        size={ModalSize.EXTRA_LARGE}
        onClose={onClose}
        aria-label={t('Version history', {
          description: 'Title of the dialog listing past versions',
        })}
      >
        <NoPaddingStyle />
        <Box
          className="--docs--modal-select-version noPadding"
          $direction="row"
          $height="calc(100vh - 2em - 12px)"
          $overflow="hidden"
        >
          <Text
            as="h1"
            $margin="0"
            id="modal-select-version-title"
            className="sr-only"
          >
            {t('Version history', {
              description: 'Title of the dialog listing past versions',
            })}
          </Text>
          <Box
            $css={css`
              overflow-y: auto;
              flex: 1;

              /* A formatting change in the colours of its author, as any
                 other change, not in the text colour */
              [data-type='modification'] .bn-suggestion-mark,
              [data-type='modification'] .bn-suggestion-node > * {
                color: var(--user-color-dark);
                background-color: color-mix(
                  in srgb,
                  var(--user-color-light) 50%,
                  white
                );
              }
            `}
          >
            <Box
              $width="100%"
              $padding={{ horizontal: 'base', vertical: 'xl' }}
              $align="center"
            >
              <DocVersionEditor history={history} />
            </Box>
          </Box>
          <Box
            $width="280px"
            $css={css`
              border-left: 1px solid
                var(--c--contextuals--border--surface--primary);
            `}
          >
            <VersionList
              history={history}
              canRestore={canRestore && !history.isRestoring}
              onClose={onClose}
              onRestore={setRestoreVersionId}
            />
          </Box>
        </Box>
      </Modal>
      {restoreVersionId && (
        <ModalConfirmationVersion
          onClose={() => setRestoreVersionId(undefined)}
          onConfirm={() => history.restore(restoreVersionId)}
          onSuccess={() => {
            setRestoreVersionId(undefined);
            onClose();
          }}
        />
      )}
    </>
  );
};
