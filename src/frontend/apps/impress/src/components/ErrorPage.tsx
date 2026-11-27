import { Button } from '@gouvfr-lasuite/ui-components';
import Head from 'next/head';
import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import HomeSvg from '@/icons/house-rounded.svg';
import RetrySvg from '@/icons/retry.svg';
import { isSafeRelativePath } from '@/utils/url';

import { Box } from './Box';
import { ButtonLink } from './Link';
import { Text } from './Text';

const ACTION_ICON_SIZE = 16;

const getSafeRefreshUrl = (target?: string): string | undefined => {
  if (!target || !isSafeRelativePath(target)) {
    return undefined;
  }

  const url = new URL(target, window.location.origin);
  return url.pathname + url.search + url.hash;
};

interface ErrorPageProps {
  illustration: ReactNode;
  title: string;
  description: string;
  refreshTarget?: string;
  /**
   * Shown inside a page that stays usable (the editor, the history): a section
   * heading, the tab keeps its title and there is no link away from the page.
   */
  inline?: boolean;
  /** When a refresh cannot help, such as for a version that fails to render. */
  hideRefresh?: boolean;
}

export const ErrorPage = ({
  illustration,
  title,
  description,
  refreshTarget,
  inline = false,
  hideRefresh = false,
}: ErrorPageProps) => {
  const { t } = useTranslation();
  const pageTitle = `${title} - ${t('Docs', { description: 'Product name, shown in page titles and the logo' })}`;

  const showHome = !inline;
  const showRefresh = !hideRefresh;

  const handleRefresh = () => {
    const safeTarget = getSafeRefreshUrl(refreshTarget);
    if (!safeTarget) {
      window.location.reload();
      return;
    }
    window.location.assign(safeTarget);
  };

  return (
    <>
      {!inline && (
        <Head>
          <title>{pageTitle}</title>
          <meta property="og:title" content={pageTitle} key="title" />
        </Head>
      )}
      <Box
        $align="center"
        $margin="auto"
        $gap="base"
        $padding={{ horizontal: 'base', bottom: 'lg' }}
        className="--docs--error-page"
      >
        <Box $align="center" $gap="xxxs">
          {illustration}
          <Text
            as={inline ? 'h2' : 'h1'}
            $size="md"
            $weight="bold"
            $textAlign="center"
            $margin="0"
            $theme="neutral"
            $variation="primary"
          >
            {title}
          </Text>
          <Text
            as="p"
            $textAlign="center"
            $maxWidth="228px"
            $theme="neutral"
            $variation="secondary"
            $margin="0"
            $size="xs"
          >
            {description}
          </Text>
        </Box>
        {(showHome || showRefresh) && (
          <Box $direction="row" $align="center" $gap="xs">
            {showHome && (
              <ButtonLink
                href="/"
                color="neutral"
                variant="tertiary"
                size="nano"
                icon={
                  <HomeSvg
                    width={ACTION_ICON_SIZE}
                    height={ACTION_ICON_SIZE}
                    aria-hidden="true"
                  />
                }
              >
                {t('Home', {
                  description: 'Button/link label to go back to the home page',
                })}
              </ButtonLink>
            )}
            {showRefresh && (
              <Button
                color="neutral"
                variant="tertiary"
                size="nano"
                icon={
                  <RetrySvg
                    width={ACTION_ICON_SIZE}
                    height={ACTION_ICON_SIZE}
                    aria-hidden="true"
                  />
                }
                onClick={handleRefresh}
              >
                {t('Refresh page', {
                  description: 'Button on the error page to reload the page',
                })}
              </Button>
            )}
          </Box>
        )}
      </Box>
    </>
  );
};
