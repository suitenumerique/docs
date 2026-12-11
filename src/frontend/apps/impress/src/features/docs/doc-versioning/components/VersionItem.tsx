import { type User as BlockNoteUser, type UserStore } from '@blocknote/core';
import { type VersionSnapshot } from '@blocknote/core/extensions';
import { useStore } from '@blocknote/react';
import {
  Button,
  DropdownMenu,
  DropdownMenuItem,
} from '@gouvfr-lasuite/ui-components';
import { forwardRef, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import RestoreIcon from '@/assets/icons/ui-kit/restore.svg';
import { Box, BoxButton, Text } from '@/components';
import { useCunninghamTheme } from '@/cunningham';
import { useDate } from '@/hooks';
import MoreIcon from '@/icons/more_horiz.svg';

import { SYSTEM_AUTHOR } from '../hooks/useDocUserStore';
import { getAuthorIds } from '../utils';

/** The authors of a version, as the user store resolves them. */
const useVersionAuthors = (
  snapshot: VersionSnapshot,
  userStore: UserStore<BlockNoteUser>,
) => {
  const users = useStore(userStore.store);

  return (
    getAuthorIds(snapshot)
      // The imported legacy saves have no author worth showing.
      .filter((id) => id !== SYSTEM_AUTHOR)
      .map((id) => users.get(id))
      .filter((user): user is BlockNoteUser => !!user)
  );
};

interface VersionItemProps {
  snapshot: VersionSnapshot;
  userStore: UserStore<BlockNoteUser>;
  isCurrent: boolean;
  isSelected: boolean;
  /** The colours of the authors, those of their changes, when shown. */
  showColors: boolean;
  canRestore: boolean;
  onSelect: () => void;
  onRestore: () => void;
}

export const VersionItem = forwardRef<HTMLButtonElement, VersionItemProps>(
  (
    {
      snapshot,
      userStore,
      isCurrent,
      isSelected,
      showColors,
      canRestore,
      onSelect,
      onRestore,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const { spacingsTokens } = useCunninghamTheme();
    const { formatDateSpecial } = useDate();
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const authors = useVersionAuthors(snapshot, userStore);
    const authorsId = useId();

    const date = formatDateSpecial(
      new Date(snapshot.createdAt).toISOString(),
      'dd MMMM · HH:mm',
    );
    const title = isCurrent
      ? t('Current', {
          description: 'Label of the current version in the version history',
        })
      : date;

    const menu: DropdownMenuItem[] = [
      {
        label: t('Restore this version', {
          description: 'Menu item restoring a version of the document',
        }),
        icon: <RestoreIcon width={20} height={20} aria-hidden="true" />,
        callback: onRestore,
      },
    ];

    return (
      <Box
        $direction="row"
        $align="flex-start"
        $radius={spacingsTokens['3xs']}
        $css={css`
          background: ${
            isSelected
              ? 'var(--c--contextuals--background--semantic--overlay--primary)'
              : 'transparent'
          };
          &:hover,
          &:focus-within {
            background: var(
              --c--contextuals--background--semantic--overlay--primary
            );
          }
        `}
        className="--docs--version-item-row"
      >
        <BoxButton
          ref={ref}
          aria-label={
            isCurrent
              ? t('Show the current version', {
                  description: 'Accessible name of the current version item',
                })
              : t('Show the version of {{date}}', {
                  description: 'Accessible name of a version item',
                  date,
                })
          }
          aria-describedby={authors.length ? authorsId : undefined}
          aria-current={isSelected ? 'true' : undefined}
          className="version-item --docs--version-item"
          $width="100%"
          $padding={{ vertical: 'xs', horizontal: 'xs' }}
          $gap={spacingsTokens['3xs']}
          onClick={onSelect}
        >
          <Text $weight="bold" $size="sm" $textAlign="left">
            {title}
          </Text>
          <Box as="span" id={authorsId} $gap={spacingsTokens['3xs']}>
            {authors.map((author) => (
              <Box
                key={author.id}
                as="span"
                $direction="row"
                $align="center"
                $gap={spacingsTokens['3xs']}
              >
                {showColors && (
                  <Box
                    as="span"
                    aria-hidden="true"
                    className="--docs--version-author-color"
                    $width="8px"
                    $height="8px"
                    $radius="50%"
                    $background={author.color}
                    $css="flex-shrink: 0;"
                  />
                )}
                <Text $size="xs" $variation="secondary" $textAlign="left">
                  {author.username}
                </Text>
              </Box>
            ))}
          </Box>
        </BoxButton>
        {/* Only on the version previewed: what is restored is what is seen */}
        {canRestore && !isCurrent && isSelected && (
          <Box
            className="--docs--version-item-actions"
            $padding={{ top: '3xs', right: '3xs' }}
          >
            <DropdownMenu
              options={menu}
              isOpen={isMenuOpen}
              onOpenChange={setIsMenuOpen}
            >
              <Button
                aria-label={t('Open the options of the version of {{date}}', {
                  description:
                    'Accessible name of the menu button of a version',
                  date,
                })}
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                size="nano"
                color="neutral"
                variant="tertiary"
                icon={<MoreIcon width={16} height={16} aria-hidden="true" />}
                // A controlled DropdownMenu does not report its opening
                onClick={() => setIsMenuOpen(!isMenuOpen)}
              />
            </DropdownMenu>
          </Box>
        )}
      </Box>
    );
  },
);

VersionItem.displayName = 'VersionItem';
