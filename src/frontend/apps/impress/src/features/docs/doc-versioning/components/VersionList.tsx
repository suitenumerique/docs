import { type VersionError } from '@blocknote/core/extensions';
import { Button, Loader, Tooltip } from '@gouvfr-lasuite/ui-components';
import { KeyboardEvent, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { css, keyframes } from 'styled-components';

import DocDiffIcon from '@/assets/icons/ui-kit/doc-diff.svg';
import { Box, ButtonCloseModal, InfiniteScroll, Text } from '@/components';

import { type VersionHistory } from '../hooks/useVersionHistory';

import { VersionItem } from './VersionItem';

const ID_KEYBOARD_HINT = 'version-list-keyboard-hint';

// Shown for 2 seconds, then gone: it only tells how to start browsing
const hideHint = keyframes`
  to {
    opacity: 0;
    visibility: hidden;
  }
`;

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
    error,
    selectError,
    hasMore,
  } = history;

  const showChangesLabel = t('Show changes', {
    description:
      'Button highlighting what the selected version changed compared with the previous one',
  });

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
    <Box
      $direction="column"
      $height="100%"
      $position="relative"
      className="--docs--version-list"
    >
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
        <Box $direction="row" $align="center" $gap="xxs">
          <Text as="h2" $margin="0" $size="h6" $weight="bold">
            {t('History', {
              description: 'Title of the version history panel',
            })}
          </Text>
          <Tooltip content={showChangesLabel} placement="bottom">
            <Button
              aria-label={showChangesLabel}
              aria-pressed={showChanges}
              size="nano"
              color={showChanges ? 'brand' : 'neutral'}
              variant={showChanges ? 'secondary' : 'tertiary'}
              icon={<DocDiffIcon width={18} height={18} aria-hidden="true" />}
              onClick={toggleShowChanges}
            />
          </Tooltip>
        </Box>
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
        isLoading={isLoading}
        next={() => void controller?.loadMore()}
        aria-label={t('Version list', {
          description: 'Accessible name of the list of versions',
        })}
        $css={css`
          overflow-y: auto;
          flex: 1;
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
          aria-describedby={ID_KEYBOARD_HINT}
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

      {versions.length > 0 && (
        <Box
          id={ID_KEYBOARD_HINT}
          className="c__tooltip"
          $position="absolute"
          $css={css`
            bottom: var(--c--globals--spacings--sm);
            left: var(--c--globals--spacings--sm);
            right: var(--c--globals--spacings--sm);
            width: fit-content;
            max-width: none;
            margin-inline: auto;
            pointer-events: none;
            animation: ${hideHint} 0.2s 2s forwards;
            @media (prefers-reduced-motion: reduce) {
              animation-duration: 0s;
            }
          `}
        >
          {t('Use ↑ and ↓ to browse versions', {
            description: 'Keyboard hint shown when the version history opens',
          })}
        </Box>
      )}
    </Box>
  );
};
