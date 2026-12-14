/**
 * Entry page of an embedded session.
 *
 * Rendered at ``/embedded/enter/#code=<code>&next=/docs/<id>/``, where an
 * application embedding Docs sends the browser, inside its iframe, once it
 * opened a session whose partitioned cookie the browser may not keep:
 *
 * - **Framed and the cookie probe passes**: the session is usable in the
 *   iframe, the page opens the document.
 * - **Framed and the probe fails**: no authenticated call can succeed from
 *   the iframe. With the single-use hand-off code of the application, the
 *   page offers to open itself in a new tab; without one, it explains that
 *   the document is not available.
 * - **Top-level** (the new tab): the page exchanges the code for a
 *   first-party session, then opens the document.
 */

import { Button } from '@gouvfr-lasuite/ui-components';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Box, Loading, Text } from '@/components';

import { EMBEDDED_ENTRY_PATH } from '../conf';
import { useCookieProbe } from '../hooks/useCookieProbe';
import { useHandoffExchange } from '../hooks/useHandoffExchange';
import { isFramed } from '../utils/frame';

export interface EmbeddedEnterProps {
  code?: string;
  nextUrl?: string;
}

const Message = ({ title, text }: { title: string; text: string }) => (
  <Box
    $height="100vh"
    $width="100vw"
    $align="center"
    $justify="center"
    $gap="1rem"
    $padding={{ horizontal: 'large' }}
  >
    <Text $size="h2" $weight="700" $textAlign="center">
      {title}
    </Text>
    <Text as="p" $textAlign="center" $maxWidth="400px" $size="m">
      {text}
    </Text>
  </Box>
);

export const EmbeddedEnter = ({ code, nextUrl }: EmbeddedEnterProps) => {
  const { t } = useTranslation();
  const { replace } = useRouter();
  // Read after mount: the page is rendered statically, without a window.
  const [framed, setFramed] = useState<boolean>();
  useEffect(() => setFramed(isFramed()), []);
  const { checking, ok } = useCookieProbe(framed === true);
  const { exchange, isExchanging, isSuccess, error } = useHandoffExchange();
  const target = nextUrl ?? '/';

  useEffect(() => {
    if (framed === false && code) {
      void exchange(code);
    }
  }, [framed, code, exchange]);

  useEffect(() => {
    if (isSuccess || (framed && ok)) {
      void replace(target);
    }
  }, [isSuccess, framed, ok, replace, target]);

  if (framed === undefined || checking || isExchanging) {
    return <Loading $height="100vh" $width="100vw" />;
  }

  if (framed && ok === false && code) {
    const newTabHref = `${EMBEDDED_ENTRY_PATH}#code=${encodeURIComponent(code)}&next=${encodeURIComponent(target)}`;
    return (
      <Box
        $height="100vh"
        $width="100vw"
        $align="center"
        $justify="center"
        $gap="1rem"
        $padding={{ horizontal: 'large' }}
      >
        <Text $size="h2" $weight="700" $textAlign="center">
          {t('Open Docs in a new tab to continue')}
        </Text>
        <Text as="p" $textAlign="center" $maxWidth="400px" $size="m">
          {t(
            'Your browser blocked the in-frame session. Open the document in a new tab to keep working.',
          )}
        </Text>
        <Box $margin={{ top: 'large' }}>
          <Button
            onClick={() =>
              window.open(newTabHref, '_blank', 'noopener,noreferrer')
            }
          >
            {t('Open in a new tab')}
          </Button>
        </Box>
      </Box>
    );
  }

  if (framed && ok === false) {
    return (
      <Message
        title={t('This document is not available')}
        text={t(
          'The session could not be opened. Please close the document and open it again from the application that shows it.',
        )}
      />
    );
  }

  if (!framed && error) {
    return (
      <Message
        title={t('This link is no longer valid')}
        text={t(
          'The session link has expired or was already used. Please open the document again from the application that shows it.',
        )}
      />
    );
  }

  if (!framed && !code) {
    return (
      <Message
        title={t('This page requires a session link')}
        text={t(
          'No session link was provided. Please open the document from the application that shows it.',
        )}
      />
    );
  }

  return <Loading $height="100vh" $width="100vw" />;
};
