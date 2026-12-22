/**
 * Embedded document layout.
 *
 * When the request grants an access to one document, the session is about
 * that document only: another application
 * shows it in its own page. The document page then renders it reusing its
 * building blocks (``DocEditor``, the scoped ``TreeProvider``/``DocTree``,
 * ``useDoc``) in a reduced layout:
 *
 * - no main menu (left-panel header with logo, home, new document, search);
 * - no share button nor share entry in the document toolbar;
 * - no user menu;
 * - the sub-document tree starts at the granted document.
 *
 * The backend remains the sole source of truth for what is actually permitted:
 * the abilities it returns gate every action.
 */
import { TreeProvider } from '@gouvfr-lasuite/ui-components';
import dynamic from 'next/dynamic';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, Loading, Text } from '@/components';
import { DEFAULT_QUERY_RETRY } from '@/core';
import {
  Doc,
  KEY_DOC,
  useDoc,
  useDocStore,
  useTrans,
} from '@/docs/doc-management';
import { getDocChildren, subPageToTree } from '@/docs/doc-tree';
import { DocTree } from '@/docs/doc-tree/components/DocTree';
import { DocEditorSkeleton, useSkeletonStore } from '@/features/skeletons';

import { useFrameResize } from '../hooks/useFrameResize';
import { isFramed } from '../utils/frame';

const narrowViewport = '(max-width: 767px)';

/**
 * The editor is loaded client-side only (blocknote/collaboration need browser
 * APIs), mirroring the regular ``/docs/[id]`` page.
 */
const DocEditor = dynamic(
  () =>
    import('@/docs/doc-editor/components/DocEditor').then((mod) => ({
      default: mod.DocEditor,
    })),
  {
    ssr: false,
    loading: () => <DocEditorSkeleton />,
  },
);

export interface EmbeddedDocLayoutProps {
  documentId: string;
  /**
   * Shown in a frame: the layout grows with its content (the embedding page
   * may resize the frame to it) instead of scrolling inside.
   */
  framed?: boolean;
}

/**
 * Loads and renders a document in the embedded layout.
 *
 * It owns the ``TreeProvider`` of the sub-document tree and composes a
 * reduced layout (tree + editor) without the regular shell chrome.
 */
export const EmbeddedDocLayout = ({ documentId }: EmbeddedDocLayoutProps) => {
  // Read after mount: the page is rendered statically, without a window.
  const [framed, setFramed] = useState(false);
  useEffect(() => setFramed(isFramed()), []);
  const layoutRef = useRef<HTMLDivElement>(null);
  useFrameResize(layoutRef, framed);

  return (
    <TreeProvider
      initialNodeId={documentId}
      onLoadChildren={async (docId: string, page: number) => {
        const doc = await getDocChildren({ docId, page });
        return {
          children: subPageToTree(doc.results),
          pagination: {
            currentPage: page,
            hasMore: !!doc.next,
            totalCount: doc.count,
          },
        };
      }}
    >
      <Box
        ref={layoutRef}
        $direction="row"
        $height={framed ? undefined : '100dvh'}
        $width="100%"
        $css={css`
          @media ${narrowViewport} {
            flex-direction: column;
          }
        `}
      >
        <EmbeddedDocTree documentId={documentId} framed={framed} />
        <EmbeddedDocMain documentId={documentId} framed={framed} />
      </Box>
    </TreeProvider>
  );
};

/** Left column: the sub-document tree, from the granted document down. */
const EmbeddedDocTree = ({ documentId, framed }: EmbeddedDocLayoutProps) => {
  const { t } = useTranslation();
  const { currentDoc } = useDocStore();

  return (
    <Box
      as="nav"
      className="--docs--embedded-left-panel"
      aria-label={t('Document tree')}
      $width="300px"
      $shrink={0}
      $css={css`
        overflow-y: ${framed ? 'visible' : 'auto'};
        overflow-x: ${framed ? 'visible' : 'hidden'};
        background-color: var(--c--contextuals--background--surface--primary);
        border-right: 1px solid var(--c--contextuals--border--surface--primary);
        @media ${narrowViewport} {
          width: 100%;
          max-height: 30dvh;
          overflow: auto;
          border-right: 0;
          border-bottom: 1px solid
            var(--c--contextuals--border--surface--primary);
        }
      `}
    >
      <Box
        $css={
          framed
            ? css`
                position: sticky;
                top: 0;
                max-height: 100dvh;
                overflow-y: auto;
                overflow-x: hidden;
                @media ${narrowViewport} {
                  position: static;
                  max-height: none;
                  overflow: visible;
                }
              `
            : undefined
        }
      >
        {currentDoc && currentDoc.id === documentId ? (
          <DocTree currentDoc={currentDoc} />
        ) : (
          <Box $padding="sm">
            <Text $size="s">{t('Loading document tree…')}</Text>
          </Box>
        )}
      </Box>
    </Box>
  );
};

/**
 * Embedded access-denied state.
 *
 * Shown when the document returns 403 (the session cannot view it).
 * Deliberately lighter than the regular ``DocPage403``: no Home link and no
 * access-request action, as the embedded layout has no main menu nor sharing.
 * The user leaves through the application that embeds the document.
 */
const EmbeddedDocDenied = () => {
  const { t } = useTranslation();

  return (
    <Box
      $height="100%"
      $width="100%"
      $align="center"
      $justify="center"
      $gap="small"
      $padding={{ horizontal: 'large' }}
      $css={css`
        text-align: center;
      `}
    >
      <Text as="h1" $size="h2" $weight="700" $margin="none">
        {t('Access denied')}
      </Text>
      <Text as="p" $size="m" $variation="secondary" $margin="none">
        {t(
          'You do not have sufficient rights to view this document. Close it and open it again from where you came if you believe this is a mistake.',
        )}
      </Text>
    </Box>
  );
};

/** Main column: the document editor (no share / user-menu chrome). */
const EmbeddedDocMain = ({ documentId, framed }: EmbeddedDocLayoutProps) => {
  const { isSkeletonVisible, setIsSkeletonVisible } = useSkeletonStore();
  const {
    data: docQuery,
    isError,
    isFetching,
    error,
  } = useDoc(
    { id: documentId },
    {
      staleTime: 30000,
      queryKey: [KEY_DOC, { id: documentId }],
      retryDelay: 1000,
      retry: (failureCount, error) => {
        if (error.status == 403 || error.status == 401 || error.status == 404) {
          return false;
        }
        return failureCount < DEFAULT_QUERY_RETRY;
      },
    },
  );

  const [doc, setDoc] = useState<Doc>();
  const { setCurrentDoc } = useDocStore();
  const { replace, asPath } = useRouter();
  const { t } = useTranslation();
  const { untitledDocument } = useTrans();

  useEffect(() => {
    if (!doc && !isError && !isSkeletonVisible) {
      setIsSkeletonVisible(true);
    }
    if (isError) {
      setIsSkeletonVisible(false);
    }
  }, [doc, isError, isSkeletonVisible, setIsSkeletonVisible]);

  useEffect(() => {
    if (!docQuery || isFetching) {
      return;
    }
    setDoc(docQuery);
    setCurrentDoc(docQuery);
  }, [docQuery, setCurrentDoc, isFetching]);

  useEffect(() => {
    return () => {
      setCurrentDoc(undefined);
      setIsSkeletonVisible(false);
    };
  }, [setCurrentDoc, setIsSkeletonVisible]);

  // Any non-403 error is unexpected in a session granted this document;
  // surface it via the generic 500 page rather than redirecting to the Docs
  // login flow, which is unusable inside the frame of another application.
  useEffect(() => {
    if (!isError || !error?.status || [403].includes(error.status)) {
      return;
    }
    const fromPath = encodeURIComponent(asPath);
    void replace(`/500?from=${fromPath}`);
  }, [isError, error?.status, replace, asPath]);

  if (isError && error?.status) {
    if (error.status === 403) {
      return <EmbeddedDocDenied />;
    }
    return <Loading />;
  }

  if (!doc) {
    return <Loading />;
  }

  return (
    <>
      <Head>
        <title>
          {doc.title || untitledDocument} - {t('Docs')}
        </title>
        <meta
          property="og:title"
          content={`${doc.title || untitledDocument} - ${t('Docs')}`}
          key="title"
        />
      </Head>
      <Box
        as="main"
        role="main"
        aria-label={t('Main content')}
        $flex={1}
        $width="100%"
        $position="relative"
        $height={framed ? undefined : '100dvh'}
        $css={css`
          overflow-y: ${framed ? 'visible' : 'auto'};
          overflow-x: clip;
          min-width: 0;
          min-height: 0;
        `}
      >
        <DocEditor doc={doc} />
      </Box>
    </>
  );
};
