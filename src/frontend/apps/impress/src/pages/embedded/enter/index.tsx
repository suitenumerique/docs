import Head from 'next/head';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { EmbeddedEnter, parseNextFromHash } from '@/docs/doc-embedded';

/**
 * Entry page of an embedded session.
 *
 * Served at `/embedded/enter/#code=<code>&next=/docs/<id>/`, where an
 * application embedding Docs sends the browser inside its iframe, and opened
 * again top-level when the browser does not keep the session cookie in the
 * iframe (see ``EmbeddedEnter``).
 *
 * The code is read from the URL hash fragment (`#code=…`), which never
 * reaches the server, so it stays out of server and proxy logs; it is then
 * removed from the address, so it does not stay in the browser history
 * either.
 */
const Page = () => {
  const { t } = useTranslation();
  const [code, setCode] = useState<string | undefined>();
  const [nextUrl, setNextUrl] = useState<string | undefined>();

  useEffect(() => {
    const hash = window.location.hash;
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const c = params.get('code');
    setCode(c ?? undefined);
    setNextUrl(parseNextFromHash(hash));
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`,
    );
  }, []);

  return (
    <>
      <Head>
        <title>{`${t('Open Docs')} - ${t('Docs')}`}</title>
        <meta
          property="og:title"
          content={`${t('Open Docs')} - ${t('Docs')}`}
          key="title"
        />
      </Head>
      <EmbeddedEnter code={code} nextUrl={nextUrl} />
    </>
  );
};

export default Page;
