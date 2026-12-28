import * as Sentry from '@sentry/nextjs';
import * as Y from '@y/y';
import { PropsWithChildren, useEffect, useReducer } from 'react';

import { UnexpectedErrorPage } from '@/components';

// Long enough to take the updates of a restore as one.
const RETRY_DELAY_MS = 1000;

interface RetryOnDocUpdateProps {
  ydoc: Y.Doc;
  retry: () => void;
}

/**
 * Renders the editor again once the document has changed: this is how a
 * version restored by anyone reaches a user who is looking at the error.
 * A render that fails again waits for the next change, so it cannot loop.
 */
const RetryOnDocUpdate = ({ ydoc, retry }: RetryOnDocUpdateProps) => {
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      // Counted from the first update, not the last one: a document that
      // keeps changing would postpone the retry forever.
      timeout ??= setTimeout(retry, RETRY_DELAY_MS);
    };

    ydoc.on('update', onUpdate);

    return () => {
      ydoc.off('update', onUpdate);
      clearTimeout(timeout);
    };
  }, [ydoc, retry]);

  return null;
};

interface DocEditorErrorBoundaryProps {
  description?: string;
  /** When reloading the page cannot bring the content back. */
  hideRefresh?: boolean;
  /**
   * The live document, when there is one: its next change gives the editor a
   * new try.
   */
  retryOnUpdateOf?: Y.Doc;
}

/**
 * Catches a render error of the editor, so that only the editor is replaced
 * by the error page: the header and its menu, with the history, stay usable.
 */
export const DocEditorErrorBoundary = ({
  children,
  description,
  hideRefresh,
  retryOnUpdateOf,
}: PropsWithChildren<DocEditorErrorBoundaryProps>) => {
  // A new key is a new boundary. Not the `resetError` of a function fallback:
  // Sentry renders that function as a component, so it would be mounted again
  // at each render of this one, and lose the pending retry.
  const [attempt, retry] = useReducer((count: number) => count + 1, 0);

  return (
    <Sentry.ErrorBoundary
      key={attempt}
      fallback={
        <>
          {retryOnUpdateOf && (
            <RetryOnDocUpdate ydoc={retryOnUpdateOf} retry={retry} />
          )}
          <UnexpectedErrorPage
            description={description}
            hideRefresh={hideRefresh}
            inline
          />
        </>
      }
      beforeCapture={(scope) => {
        scope.setTag('errorBoundary', 'doc-editor');
      }}
    >
      {children}
    </Sentry.ErrorBoundary>
  );
};
