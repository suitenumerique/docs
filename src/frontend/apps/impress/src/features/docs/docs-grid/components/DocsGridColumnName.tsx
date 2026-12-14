import { Button } from '@gouvfr-lasuite/ui-components';
import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, Text } from '@/components';
import { DocDefaultFilter, DocsOrdering } from '@/docs/doc-management/types';
import ArrowUpDownIcon from '@/icons/arrow-up-down.svg';
import ClockIcon from '@/icons/clock.svg';
import { useResponsiveStore } from '@/stores';

type DocsGridColumnNameProps = {
  ordering: DocsOrdering;
  setOrdering: React.Dispatch<React.SetStateAction<DocsOrdering>>;
  target?: DocDefaultFilter;
};

export const DocsGridColumnName = ({
  target = DocDefaultFilter.ALL_DOCS,
  ordering,
  setOrdering,
}: DocsGridColumnNameProps) => {
  const canSort = target !== DocDefaultFilter.TRASHBIN;

  return (
    <Box
      $display="grid"
      $css={css`
        grid-column: 1 / -1;
        grid-template-columns: subgrid;
      `}
      data-testid="docs-grid-header"
    >
      {canSort ? (
        <DocGridColumnWithSort ordering={ordering} setOrdering={setOrdering} />
      ) : (
        <DocGridColumnWithoutSort />
      )}
    </Box>
  );
};

const DocGridColumnWithSort = ({
  ordering,
  setOrdering,
}: {
  ordering: DocsOrdering;
  setOrdering: React.Dispatch<React.SetStateAction<DocsOrdering>>;
}) => {
  const { t } = useTranslation();
  const { isSmallMobile } = useResponsiveStore();
  const defaultOrdering: Record<'title' | 'updated_at', DocsOrdering> = {
    title: 'title',
    updated_at: '-updated_at',
  };
  const toggleOrdering = (field: 'title' | 'updated_at') => {
    setOrdering((prevOrdering) => {
      if (prevOrdering === field) {
        return `-${field}` as DocsOrdering;
      }
      if (prevOrdering === `-${field}`) {
        return field;
      }
      return defaultOrdering[field];
    });
  };

  return (
    <>
      <Box $padding={{ all: '3xs' }}>
        <DocGridSortButton
          label={t('Name', {
            description: 'Column header and sort button: document name',
          })}
          ariaLabel={t('Name', {
            description: 'Column header and sort button: document name',
          })}
          ordering={ordering}
          field="title"
          defaultOrdering={defaultOrdering.title}
          onClick={() => toggleOrdering('title')}
        />
      </Box>
      {!isSmallMobile && (
        <Box $padding={{ vertical: '3xs' }}>
          <DocGridSortButton
            label={
              <Text
                $size="xs"
                $weight="500"
                $variation="secondary"
                $direction="row"
                $align="center"
                $gap="2xs"
              >
                <ClockIcon width={16} height={16} aria-hidden="true" />{' '}
                {t('Last modified', {
                  description:
                    'Column header and sort button: date of last modification',
                })}
              </Text>
            }
            ariaLabel={t('Last modified', {
              description:
                'Column header and sort button: date of last modification',
            })}
            ordering={ordering}
            field="updated_at"
            defaultOrdering={defaultOrdering.updated_at}
            onClick={() => toggleOrdering('updated_at')}
          />
        </Box>
      )}
    </>
  );
};

// Only the trashbin, ordered by deletion date
const DocGridColumnWithoutSort = () => {
  const { t } = useTranslation();
  const { isSmallMobile } = useResponsiveStore();

  return (
    <>
      <Box $padding={{ all: '3xs' }}>
        <Text $size="xs" $variation="secondary" $weight="500">
          {t('Name', {
            description: 'Column header and sort button: document name',
          })}
        </Text>
      </Box>
      {!isSmallMobile && (
        <Box $padding={{ vertical: '3xs' }}>
          <Text
            $size="xs"
            $weight="500"
            $variation="secondary"
            $direction="row"
            $align="center"
            $gap="2xs"
          >
            <ClockIcon width={16} height={16} aria-hidden="true" />{' '}
            {t('Days remaining', {
              description:
                'Column header of the trashbin: days before permanent deletion',
            })}
          </Text>
        </Box>
      )}
    </>
  );
};

const DocGridSortButton = ({
  label,
  ariaLabel,
  field,
  ordering,
  defaultOrdering,
  onClick,
}: {
  label: ReactNode;
  ariaLabel: string;
  field: 'title' | 'updated_at';
  ordering: DocsOrdering;
  defaultOrdering: DocsOrdering;
  onClick: () => void;
}) => {
  const { t } = useTranslation();
  const isActive = ordering?.includes(field);
  // The default ordering is not always ascending: "Last modified" starts at
  // `-updated_at`, newest first. Reading the direction off "differs from the
  // default" therefore announced the reverse, so the sign of the ordering is
  // what answers it. Whether it differs from the default only styles the button.
  const isDefaultOrdering = ordering === defaultOrdering;
  const isDescending = ordering?.startsWith('-') ?? false;

  return (
    <Box $direction="row" $align="center" $gap="2xs">
      <Text $size="xs" $weight="500" $variation="secondary">
        {label}
      </Text>
      <Button
        size="nano"
        onClick={onClick}
        data-testid={`docs-grid-sort-${field}`}
        aria-label={
          isActive
            ? t(
                'Sorted documents by {{label}}, {{direction}}. Activate to reverse.',
                {
                  description: 'Accessible name of a sort button, current sort',
                  label: ariaLabel,
                  direction: isDescending
                    ? t('descending', {
                        description: 'Sort direction, from highest to lowest',
                      })
                    : t('ascending', {
                        description: 'Sort direction, from lowest to highest',
                      }),
                },
              )
            : t('Sort documents by {{label}}', {
                description: 'Accessible name of a sort button',
                label: ariaLabel,
              })
        }
        iconPosition="right"
        icon={<ArrowUpDownIcon width={16} height={16} aria-hidden="true" />}
        variant={isDefaultOrdering ? 'secondary' : 'tertiary'}
        color={isActive ? 'brand' : 'neutral'}
      />
    </Box>
  );
};
