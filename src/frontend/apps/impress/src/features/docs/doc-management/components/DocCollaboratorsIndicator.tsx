import { useTranslation } from 'react-i18next';

import { Box, Icon } from '@/components';

export const DocCollaboratorsIndicator = ({ count }: { count: number }) => {
  const { t } = useTranslation();
  if (count <= 1) {
    return null;
  }

  return (
    <Box as="span" $direction="row" $align="center">
      <Icon
        $size="sm"
        $theme="neutral"
        $variation="tertiary"
        iconName="group"
        aria-hidden="true"
      />
      <span className="sr-only">
        {t('Shared with other collaborators', {
          description:
            'Screen reader description of a shared document indicator',
        })}
      </span>
    </Box>
  );
};
