import { type VersionOperationResult } from '@blocknote/core/extensions';
import {
  Button,
  Modal,
  ModalSize,
  VariantType,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createGlobalStyle } from 'styled-components';

import { Box, Text } from '@/components';
import { useThreadStore } from '@/docs/doc-comments/stores/useThreadStore';

const ModalStyle = createGlobalStyle`
  .c__modal__title {
    margin-bottom: var(--c--globals--spacings--sm);
  }
`;

interface ModalConfirmationVersionProps {
  onClose: () => void;
  onSuccess: () => void;
  /** Restores the version; the live document has it once it resolves. */
  onConfirm: () => Promise<VersionOperationResult>;
}

export const ModalConfirmationVersion = ({
  onClose,
  onSuccess,
  onConfirm,
}: ModalConfirmationVersionProps) => {
  const { t } = useTranslation();
  const { toast } = useToastProvider();
  const { threadStore } = useThreadStore();
  const [isPending, setIsPending] = useState(false);

  const restore = async () => {
    setIsPending(true);
    try {
      const result = await onConfirm();
      if (result.status === 'done') {
        toast(
          t('Version restored successfully', {
            description: 'Toast shown after restoring an older version',
          }),
          VariantType.SUCCESS,
        );
        threadStore?.refreshThreads();
        onSuccess();
        return;
      }
      if (result.status === 'cancelled') {
        return;
      }
    } catch {
      // reported below, like an expected failure
    } finally {
      setIsPending(false);
    }

    toast(
      t('The version could not be restored.', {
        description: 'Toast shown when restoring an older version failed',
      }),
      VariantType.ERROR,
    );
  };

  const title = t('Restore this version?', {
    description: 'Title of the dialog confirming restoring a version',
  });

  return (
    <Modal
      isOpen
      closeOnClickOutside
      onClose={onClose}
      aria-label={title}
      rightActions={
        <>
          <Button variant="secondary" fullWidth autoFocus onClick={onClose}>
            {t('Cancel', {
              description: 'Button to dismiss a dialog without confirming',
            })}
          </Button>
          <Button fullWidth disabled={isPending} onClick={() => void restore()}>
            {t('Restore', {
              description:
                'Button to restore a deleted document or an older version',
            })}
          </Button>
        </>
      }
      size={ModalSize.SMALL}
      title={title}
    >
      <ModalStyle />
      <Box className="--docs--modal-confirmation-version">
        <Text $variation="secondary" as="p" $margin="none">
          {t(
            'Your current version will be saved in the history before restoring.',
            { description: 'Explanation in the restore version dialog' },
          )}
        </Text>
      </Box>
    </Modal>
  );
};
