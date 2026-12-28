import { Button } from '@gouvfr-lasuite/ui-components';
import { PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';
import { InView } from 'react-intersection-observer';

import { Box, BoxType } from '@/components';

import { Loading } from './Loading';

interface InfiniteScrollProps extends BoxType {
  hasMore: boolean;
  isLoading: boolean;
  next: () => void;
  scrollContainer?: HTMLElement | null;
  buttonLabel?: string;
}

export const InfiniteScroll = ({
  children,
  hasMore,
  isLoading,
  next,
  buttonLabel,
  ...boxProps
}: PropsWithChildren<InfiniteScrollProps>) => {
  const { t } = useTranslation();
  const loadMore = (inView: boolean) => {
    if (!inView || isLoading) {
      return;
    }
    void next();
  };

  return (
    <Box
      {...boxProps}
      className={`--docs--infinite-scroll ${boxProps.className || ''}`}
    >
      {children}
      {isLoading && (
        <Loading loaderProps={{ size: 'small' }} $margin={{ vertical: 'sm' }} />
      )}
      {/* Loads on scroll; the button only serves the keyboard and screen readers */}
      {!isLoading && hasMore && (
        <InView as="div" onChange={loadMore}>
          <Button
            onClick={() => void next()}
            color="brand"
            variant="tertiary"
            className="sr-only"
          >
            {buttonLabel ??
              t('Load more', {
                description: 'Button to load the next items of a list',
              })}
          </Button>
        </InView>
      )}
    </Box>
  );
};
