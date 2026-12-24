import { type VersionError } from '@blocknote/core/extensions';
import { Checkbox, Loader } from '@gouvfr-lasuite/ui-components';
import { KeyboardEvent, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, ButtonCloseModal, InfiniteScroll, Text } from '@/components';

import { type VersionHistory } from '../hooks/useVersionHistory';

import { VersionItem } from './VersionItem';

const ID_KEYBOARD_HINT = 'version-list-keyboard-hint';

const useErrorMessage = () => {
  const { t } = useTranslation();

  return (error: VersionError) =>
    error.type === 'network' || error.type === 'timeout'
      ? t('The version history cannot be reached, check your connection.', {
          description: 'Error of the version history when offline',
        })
      : error.type === 'forbidden'
        ? t('You are not allowed to see the version history.', {
            description: 'Error of the version history without the right',
          })
        : t('The version history could not be loaded.', {
            description: 'Error of the version history',
          });
};

const useSelectErrorMessage = () => {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();

  return (error: VersionError) =>
    error.type === 'network' ||
    error.type === 'timeout' ||
    error.type === 'forbidden'
      ? errorMessage(error)
      : t('This version could not be loaded, try again in a moment.', {
          description: 'Error when a version of the history fails to load',
        });
};

interface VersionListProps {
  history: VersionHistory;
  canRestore: boolean;
  onClose: () => void;
  onRestore: (versionId: string) => void;
}

export const VersionList = ({
  history,
  canRestore,
  onClose,
  onRestore,
}: VersionListProps) => {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const selectErrorMessage = useSelectErrorMessage();
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const {
    versions,
    selectedId,
    displayedId,
    select,
    showChanges,
    toggleShowChanges,
    controller,
    userStore,
    isLoading,
    isLoadingMore,
    error,
    selectError,
    hasMore,
  } = history;

  const hasVersions = versions.length > 0;

  // Focus the version previewed once listed, so the arrows browse at once
  const hasFocusedRef = useRef(false);
  useEffect(() => {
    const index = versions.findIndex((version) => version.id === selectedId);
    if (hasFocusedRef.current || index < 0) {
      return;
    }

    hasFocusedRef.current = true;
    itemRefs.current[index]?.focus();
  }, [versions, selectedId]);

  // A version that fails to load leaves the selection on the one displayed:
  // the focus goes back to it, or the arrows would go on from another row
  useEffect(() => {
    const focused = itemRefs.current.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    const index = versions.findIndex((version) => version.id === selectedId);
    if (!selectError || focused < 0 || index < 0 || focused === index) {
      return;
    }

    itemRefs.current[index]?.focus();
  }, [versions, selectedId, selectError]);

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();

    const index = versions.findIndex((version) => version.id === selectedId);
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0 || next >= versions.length) {
      if (next >= versions.length && hasMore) {
        void controller?.loadMore();
      }
      return;
    }

    void select(versions[next].id);
    itemRefs.current[next]?.focus();
  };

  return (
    <Box $direction="column" $height="100%" className="--docs--version-list">
      <Box
        $direction="row"
        $align="center"
        $justify="space-between"
        $padding="sm"
        $css={css`
          border-bottom: 1px solid
            var(--c--contextuals--border--surface--primary);
        `}
      >
        <Text as="h2" $margin="0" $size="h6" $weight="bold">
          {t('History', {
            description: 'Title of the version history panel',
          })}
        </Text>
        <ButtonCloseModal
          aria-label={t('Close the version history modal', {
            description:
              'Accessible name of the button closing the version history',
          })}
          onClick={onClose}
          size="nano"
        />
      </Box>

      {selectError && (
        <Box $padding={{ horizontal: 'sm', top: 'xs' }}>
          <Text $theme="danger" $size="sm" role="alert">
            {selectErrorMessage(selectError)}
          </Text>
        </Box>
      )}

      <InfiniteScroll
        hasMore={hasMore}
        // the first page has its own loader, below
        isLoading={isLoadingMore}
        next={() => void controller?.loadMore()}
        aria-label={t('Version list', {
          description: 'Accessible name of the list of versions',
        })}
        // min-height lets the list scroll above the footer rather than push it
        // out of the panel, hiding the last versions
        $css={css`
          overflow-y: auto;
          flex: 1;
          min-height: 0;
        `}
      >
        {isLoading && (
          <Box $align="center" $margin="large">
            <Loader />
          </Box>
        )}
        {!isLoading && !error && versions.length === 0 && (
          <Box $align="center" $margin="large">
            <Text $size="sm" $weight="bold">
              {t('No versions', {
                description: 'Message when a document has no past version',
              })}
            </Text>
          </Box>
        )}
        <Box
          as="ul"
          role="list"
          $padding="xs"
          $margin="none"
          $gap="xxs"
          aria-describedby={hasVersions ? ID_KEYBOARD_HINT : undefined}
          onKeyDown={onKeyDown}
        >
          {versions.map((version, index) => (
            <Box as="li" key={version.id} $css="list-style: none;">
              <VersionItem
                ref={(element) => {
                  itemRefs.current[index] = element;
                }}
                snapshot={version}
                userStore={userStore}
                isCurrent={index === 0}
                isSelected={version.id === selectedId}
                showColors={showChanges}
                // what is restored is what the preview shows, not a version
                // still loading
                canRestore={canRestore && version.id === displayedId}
                onSelect={() => void select(version.id)}
                onRestore={() => onRestore(version.id)}
              />
            </Box>
          ))}
        </Box>
        {error && (
          <Box $margin="small">
            <Text $theme="danger" $size="sm" role="alert">
              {errorMessage(error)}
            </Text>
          </Box>
        )}
      </InfiniteScroll>

      {hasVersions && (
        // In the flow below the list, not over it, so the last version stays
        // reachable
        <Box
          $justify="center"
          $margin={{ horizontal: 'sm', top: 'xs', bottom: 'sm' }}
          $padding={{ horizontal: 'xs', vertical: '4xs', bottom: 'xs' }}
          $radius="var(--c--globals--spacings--xs)"
          $background="var(--c--contextuals--background--surface--tertiary)"
          $css={css`
            flex-shrink: 0;
            min-height: 50px;
            border: 1px solid var(--c--contextuals--border--surface--primary);
            box-shadow: 0 2px 4px rgb(0 0 0 / 5%);
          `}
        >
          <Checkbox
            label={t('Show changes', {
              description:
                'Checkbox of the version history highlighting what the selected version changed compared with the previous one',
            })}
            checked={showChanges}
            onChange={toggleShowChanges}
          />
          <Text
            id={ID_KEYBOARD_HINT}
            $size="xs"
            $variation="tertiary"
            $theme="neutral"
          >
            {t('Use ↑ and ↓ to browse versions', {
              description: 'Keyboard hint at the bottom of the version history',
            })}
          </Text>
        </Box>
      )}
    </Box>
  );
};
