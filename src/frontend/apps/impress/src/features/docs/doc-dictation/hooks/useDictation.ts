import { useCallback, useEffect, useRef, useState } from 'react';

import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';

import { getDictationModel } from '../conf';
import { insertDictatedText, setDictationPreview } from '../libs/editorText';
import { openMicrophone } from '../libs/microphone';
import {
  DictationStatus,
  DictationWorkerRequest,
  DictationWorkerResponse,
} from '../types';

export type DictationError = 'microphone' | 'recognition';

/** Shown at the caret while listening, before the first words. */
const LISTENING_PREVIEW = '…';

interface UseDictationProps {
  editor?: DocsBlockNoteEditor;
  locale?: string;
  onError: (error: DictationError) => void;
}

/**
 * Types in the editor what the user says, recognized in the browser.
 */
export const useDictation = ({
  editor,
  locale,
  onError,
}: UseDictationProps) => {
  const [status, setStatus] = useState<DictationStatus>('idle');
  const workerRef = useRef<Worker>(undefined);
  const closeMicrophoneRef = useRef<() => void>(undefined);
  /** Changes on each start and stop, to drop a microphone opened too late. */
  const attemptRef = useRef(0);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const closeMicrophone = useCallback(() => {
    attemptRef.current++;
    closeMicrophoneRef.current?.();
    closeMicrophoneRef.current = undefined;
    setStatus('idle');
  }, []);

  /** Drops everything, including the words not inserted yet. */
  const reset = useCallback(() => {
    closeMicrophone();
    workerRef.current?.terminate();
    workerRef.current = undefined;
    if (editor) {
      setDictationPreview(editor);
    }
  }, [closeMicrophone, editor]);

  // The text must never land in another document
  useEffect(() => reset, [reset]);

  const getWorker = useCallback(
    (editor: DocsBlockNoteEditor) => {
      if (workerRef.current) {
        return workerRef.current;
      }

      const worker = new Worker(
        new URL('../libs/dictation.worker.ts', import.meta.url),
        { name: 'dictation' },
      );
      const fail = () => {
        reset();
        onErrorRef.current('recognition');
      };
      worker.onerror = fail;
      worker.onmessage = ({ data }: MessageEvent<DictationWorkerResponse>) => {
        const isListening = !!closeMicrophoneRef.current;

        switch (data.type) {
          case 'listening':
            if (isListening) {
              setStatus('listening');
              setDictationPreview(editor, LISTENING_PREVIEW);
            }
            break;
          case 'text':
            if (data.committed) {
              insertDictatedText(editor, data.committed);
            }
            setDictationPreview(
              editor,
              data.preview || (isListening ? LISTENING_PREVIEW : undefined),
            );
            break;
          case 'error':
            console.error('Dictation:', data.message);
            fail();
            break;
        }
      };
      workerRef.current = worker;

      return worker;
    },
    [reset],
  );

  /** The words already said are still inserted, once recognized. */
  const stop = useCallback(() => {
    closeMicrophone();
    workerRef.current?.postMessage({
      type: 'stop',
    } satisfies DictationWorkerRequest);
  }, [closeMicrophone]);

  const start = useCallback(async () => {
    const dictationModel = getDictationModel(locale);
    if (!editor || !dictationModel) {
      return;
    }

    const attempt = ++attemptRef.current;
    setStatus('loading');

    try {
      const close = await openMicrophone((samples) => {
        workerRef.current?.postMessage(
          { type: 'audio', samples } satisfies DictationWorkerRequest,
          [samples.buffer],
        );
      }, stop);

      if (attempt !== attemptRef.current) {
        close();
        return;
      }
      closeMicrophoneRef.current = close;
    } catch (error) {
      if (attempt === attemptRef.current) {
        console.error('Dictation:', error);
        closeMicrophone();
        onErrorRef.current('microphone');
      }
      return;
    }

    getWorker(editor).postMessage({
      type: 'start',
      ...dictationModel,
    } satisfies DictationWorkerRequest);
  }, [closeMicrophone, editor, getWorker, locale, stop]);

  return { status, start, stop };
};
