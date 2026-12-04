import {
  Button,
  DropdownMenu,
  DropdownMenuItem,
  Loader,
} from '@gouvfr-lasuite/ui-components';
import { useRouter } from 'next/router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ButtonLink, Text } from '@/components';
import { useConfig } from '@/core/config/api/useConfig';
import { useLeftPanelStore } from '@/features/left-panel/stores/useLeftPanelStore';
import ArrowDownIcon from '@/icons/arrow-drop-down.svg';
import SubDocIcon from '@/icons/doc-new-subdoc.svg';
import PlusIcon from '@/icons/doc-plus.svg';
import UploadIcon from '@/icons/upload-arrow.svg';
import { useResponsiveStore } from '@/stores/useResponsiveStore';

import { useCreateChildDoc } from '../api/useCreateChildDoc';
import { useImport } from '../hooks/useImport';
import { useDocStore } from '../stores/useDocStore';

interface NewDocButtonProps {
  onClose?: () => void;
}

export const NewDocButton = ({ onClose }: NewDocButtonProps) => {
  const { t } = useTranslation();
  const { currentDoc } = useDocStore();
  const { data: config } = useConfig();
  // On a doc page, the menu only offers to create or import a sub-doc: hide
  // it when the user cannot create children there
  const isDropdownEnabled = currentDoc
    ? currentDoc.abilities.children_create
    : config?.CONVERSION_UPLOAD_ENABLED;

  return (
    <>
      <ButtonLink
        href="/docs/new"
        data-testid="new-doc-button"
        color="brand"
        onClick={() => {
          onClose?.();
        }}
        icon={<PlusIcon aria-hidden="true" width={24} height={24} />}
        style={{
          borderRadius: isDropdownEnabled ? '4px 0 0 4px' : '4px',
          borderRight:
            '1px solid var(--c--contextuals--background--palette--brand--primary)',
        }}
      >
        <Text $withThemeInherited $size="md" $weight="500">
          {t('New', { description: 'Button to create a new document' })}
        </Text>
      </ButtonLink>
      {isDropdownEnabled && <DropdownArrow />}
    </>
  );
};

export function DropdownArrow() {
  const { isMobile } = useResponsiveStore();
  const { closePanel } = useLeftPanelStore();
  const router = useRouter();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { currentDoc } = useDocStore();
  const { t } = useTranslation();
  const {
    getInputProps,
    open: openImport,
    isPending: isImportPending,
    isEnabled: isImportEnabled,
  } = useImport({
    parentId: currentDoc?.id,
    onImportSuccess: (doc) => {
      void router.push(`/docs/${doc.id}/`);
      if (isMobile) {
        closePanel();
      }
    },
  });
  const { mutate: createChildDoc } = useCreateChildDoc({
    onSuccess: (newDoc) => {
      void router.push(`/docs/${newDoc.id}`);
      if (isMobile) {
        closePanel();
      }
    },
  });

  const toggleMenu = useCallback(() => {
    setIsMenuOpen((open) => !open);
  }, []);

  const options = useMemo<DropdownMenuItem[]>(
    () => [
      {
        label: t('New sub-doc', {
          description: 'Action to create a doc nested under the current doc',
        }),
        icon: <SubDocIcon aria-hidden="true" width="24" height="24" />,
        callback: () => {
          if (currentDoc) {
            createChildDoc({
              parentId: currentDoc.id,
            });
          }
        },
        isHidden: !currentDoc?.abilities.children_create,
      },
      {
        label: currentDoc
          ? t('Import a sub-doc', {
              description:
                'Menu action to create a doc nested under the current doc from a file',
            })
          : t('Import a document', {
              description: 'Menu action to create a document from a file',
            }),
        icon: <UploadIcon aria-hidden="true" width="24" height="24" />,
        callback: openImport,
        isHidden:
          !isImportEnabled ||
          (!!currentDoc && !currentDoc.abilities.children_create),
      },
    ],
    [t, openImport, currentDoc, createChildDoc, isImportEnabled],
  );

  return (
    <>
      <DropdownMenu
        options={options}
        isOpen={isMenuOpen}
        onOpenChange={setIsMenuOpen}
      >
        <Button
          aria-label={t('Open new document options', {
            description:
              'Accessible name of the button opening the new document menu',
          })}
          color="brand"
          variant="primary"
          iconPosition="left"
          icon={
            isImportPending ? (
              <Loader size="small" />
            ) : (
              <ArrowDownIcon aria-hidden="true" width="24" height="24" />
            )
          }
          onClick={!isImportPending ? toggleMenu : undefined}
          aria-disabled={isImportPending}
          style={{ borderRadius: '0 4px 4px 0', width: '30px' }}
        />
      </DropdownMenu>
      <input {...getInputProps()} />
    </>
  );
}
