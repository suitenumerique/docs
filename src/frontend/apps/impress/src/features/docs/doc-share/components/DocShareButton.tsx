import {
  Button,
  useModal,
  useTreeContext,
} from '@gouvfr-lasuite/ui-components';
import dynamic from 'next/dynamic';
import { useTranslation } from 'react-i18next';

import SharedSVG from '@/assets/icons/ui-kit/shared.svg';
import { CardFloatingBar } from '@/components/FloatingBar';
import { Doc } from '@/docs/doc-management/types';
import { useAuth } from '@/features/auth';
import { useFocusStore } from '@/stores/useFocusStore';

import { useCopyDocLink } from '@/docs/doc-management/hooks/useCopyDocLink';

import { KEY_LIST_DOC_ACCESSES, useDocAccesses } from '../api';

const DocShareModal = dynamic(
  () =>
    import('./DocShareModal').then((mod) => ({
      default: mod.DocShareModal,
    })),
  { ssr: false },
);

interface DocShareButtonProps {
  doc: Doc;
  isDisabled?: boolean;
  isHidden?: boolean;
}

export const DocShareButton = ({
  doc,
  isDisabled,
  isHidden,
}: DocShareButtonProps) => {
  const { t } = useTranslation();
  const { addLastFocus, restoreFocus } = useFocusStore();
  const treeContext = useTreeContext<Doc>();
  const modalShare = useModal();
  const { data: accesses } = useDocAccesses(
    {
      docId: doc.id,
    },
    {
      enabled: doc.abilities.accesses_view,
      queryKey: [KEY_LIST_DOC_ACCESSES, doc.id],
    },
  );
  const { authenticated } = useAuth();
  const copyDocLink = useCopyDocLink(doc.id);
  // Non-members reach the doc through its link: they cannot see the
  // members, so Share would only lead them to request access.
  const isNonMember =
    authenticated && !doc.abilities.accesses_view && !doc.deleted_at;

  const hasAccesses = !!accesses && accesses.length > 1; // more than the current user

  if (isHidden || !authenticated) {
    return null;
  }

  if (isNonMember) {
    return (
      <CardFloatingBar className="--docs--card--share">
        <Button
          color="neutral"
          size="small"
          variant="tertiary"
          onClick={copyDocLink}
          disabled={isDisabled}
          aria-label={t('Copy link', {
            description: 'Dropdown menu item to copy the document link',
          })}
          data-test="copy-link-button"
        >
          {t('Copy link', {
            description: 'Dropdown menu item to copy the document link',
          })}
        </Button>
      </CardFloatingBar>
    );
  }

  return (
    <>
      <CardFloatingBar className="--docs--card--share">
        <Button
          color={hasAccesses ? 'brand' : 'neutral'}
          size="small"
          variant={hasAccesses ? 'secondary' : 'tertiary'}
          onClick={(e) => {
            addLastFocus(e.currentTarget);
            modalShare.open();
          }}
          disabled={isDisabled}
          icon={
            hasAccesses ? (
              <SharedSVG width={24} height={24} aria-hidden="true" />
            ) : undefined
          }
          aria-label={
            hasAccesses
              ? t('Shared', {
                  description:
                    'Share button label when the document is already shared',
                })
              : t('Share', {
                  description: 'Dropdown menu item to share the document',
                })
          }
          data-test="share-button"
        >
          {hasAccesses
            ? t('Shared', {
                description:
                  'Share button label when the document is already shared',
              })
            : t('Share', {
                description: 'Dropdown menu item to share the document',
              })}
        </Button>
      </CardFloatingBar>
      {modalShare.isOpen && (
        <DocShareModal
          onClose={() => {
            modalShare.close();
            restoreFocus();
          }}
          doc={doc}
          isRootDoc={treeContext?.root?.id === doc.id}
        />
      )}
    </>
  );
};
