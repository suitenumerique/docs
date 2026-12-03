import { useEffect } from 'react';

import { BlockNoteReaderView } from '@/docs/doc-editor/components/BlockNoteEditor';
import { DocEditorContainer } from '@/docs/doc-editor/components/DocEditor';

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
      <BlockNoteReaderView editor={editor} isMainEditor={false} />
    </DocEditorContainer>
  );
};
