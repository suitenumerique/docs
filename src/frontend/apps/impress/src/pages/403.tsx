import { useRouter } from 'next/router';
import { ReactElement, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import Error403Svg from '@/assets/icons/error-403.svg';
import { ErrorPage } from '@/components';
import { useAuth } from '@/features/auth';
import { StandalonePageLayout } from '@/layouts';
import { NextPageWithLayout } from '@/types/next';

const Page: NextPageWithLayout = () => {
  const { t } = useTranslation();
  const { authenticated } = useAuth();
  const { replace } = useRouter();

  useEffect(() => {
    if (authenticated) {
      void replace(`/`);
    }
  }, [authenticated, replace]);

  return (
    <ErrorPage
      illustration={<Error403Svg aria-hidden="true" />}
      title={t('Access denied', {
        description: 'Heading of the page shown when the login is refused',
      })}
      description={t(
        'You do not have the necessary permissions to access this application. Contact your administrator.',
        { description: 'Message of the page shown when the login is refused' },
      )}
      hideRefresh
    />
  );
};

Page.getLayout = function getLayout(page: ReactElement) {
  return <StandalonePageLayout>{page}</StandalonePageLayout>;
};

export default Page;
