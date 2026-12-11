import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { BlockNoteReaderView } from '@/docs/doc-editor/components/BlockNoteEditor';
import { DocEditorContainer } from '@/docs/doc-editor/components/DocEditor';
import { DocEditorErrorBoundary } from '@/docs/doc-editor/components/DocEditorErrorBoundary';

import { type VersionHistory } from '../hooks/useVersionHistory';

import { DocVersionHeader } from './DocVersionHeader';

interface DocVersionEditorProps {
  history: VersionHistory;
}

/**
 * The preview of the version history: the editor the versioning controller
 * shows the versions in.
 */
export const DocVersionEditor = ({ history }: DocVersionEditorProps) => {
  const { t } = useTranslation();
  const { editor, controller } = history;

  // Opened once the view above is mounted: the controller forks its binding.
  useEffect(() => {
    if (!controller) {
      return;
    }

    controller.open();
    void controller.list();

    return () => controller.close();
  }, [controller]);

  return (
    <DocEditorContainer
      docHeader={<DocVersionHeader />}
      isDeletedDoc={false}
      readOnly={true}
    >
      <DocEditorErrorBoundary
        description={t(
          'This version cannot be displayed. Select another one to restore.',
          {
            description:
              'Shown in the history in place of a version that fails to render',
          },
        )}
        hideRefresh
      >
        <BlockNoteReaderView editor={editor} isMainEditor={false} />
      </DocEditorErrorBoundary>
    </DocEditorContainer>
  );
};
