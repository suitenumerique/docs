import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/docs/doc-editor/stores';
import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';
import { AppWrapper } from '@/tests/utils';

import { DictationButton } from '../components/DictationButton';
import { DictationWorkerRequest, DictationWorkerResponse } from '../types';

const { openMicrophone, closeMicrophone, insertDictatedText } = vi.hoisted(
  () => ({
    openMicrophone: vi.fn(),
    closeMicrophone: vi.fn(),
    insertDictatedText: vi.fn(),
  }),
);
vi.mock('../libs/microphone', () => ({ openMicrophone }));
vi.mock('../libs/editorText', () => ({
  insertDictatedText,
  setDictationPreview: vi.fn(),
}));

let worker: FakeWorker;

class FakeWorker {
  onmessage?: (event: { data: DictationWorkerResponse }) => void;
  postMessage = vi.fn<(request: DictationWorkerRequest) => void>();
  terminate = vi.fn();

  constructor() {
    worker = this;
  }

  answer(data: DictationWorkerResponse) {
    act(() => this.onmessage?.({ data }));
  }
}

const editor = {} as DocsBlockNoteEditor;
const getButton = () => screen.getByRole('button', { name: 'Dictation' });

const renderAndStart = async () => {
  const user = userEvent.setup();
  render(<DictationButton />, { wrapper: AppWrapper });
  await user.click(getButton());
  return user;
};

describe('DictationButton', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', FakeWorker);
    openMicrophone.mockResolvedValue(closeMicrophone);
    useEditorStore.setState({ editor });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    useEditorStore.setState({ editor: undefined });
  });

  it('toggles the dictation, and keeps the words recognized after the stop', async () => {
    const user = await renderAndStart();
    expect(getButton()).toHaveAttribute('aria-pressed', 'true');
    expect(getButton()).toHaveAttribute('aria-busy', 'true');
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'start',
      model: 'en-es-it-pt',
      language: 'en',
    });

    worker.answer({ type: 'listening' });
    expect(getButton()).toHaveAttribute('aria-busy', 'false');

    await user.click(getButton());
    expect(getButton()).toHaveAttribute('aria-pressed', 'false');
    expect(closeMicrophone).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'stop' });

    worker.answer({ type: 'text', committed: 'Last words.', preview: '' });
    expect(insertDictatedText).toHaveBeenCalledWith(editor, 'Last words.');
  });

  it('tells the user when the microphone is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openMicrophone.mockRejectedValue(new Error('NotAllowedError'));
    await renderAndStart();

    expect(
      await screen.findByText(/Docs cannot use your microphone/),
    ).toBeVisible();
    expect(getButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it('closes the microphone when the recognition fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderAndStart();
    worker.answer({ type: 'error', message: 'HTTP 404' });

    expect(
      await screen.findByText(/The dictation is not available/),
    ).toBeVisible();
    expect(closeMicrophone).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('closes a microphone opened after the user gave up', async () => {
    let open = (_close: () => void) => {};
    openMicrophone.mockReturnValue(
      new Promise((resolve) => {
        open = resolve;
      }),
    );
    const user = await renderAndStart();
    await user.click(getButton());
    await act(async () => open(closeMicrophone));

    expect(closeMicrophone).toHaveBeenCalledOnce();
    expect(getButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it('stops everything when the document changes', async () => {
    await renderAndStart();
    act(() => useEditorStore.setState({ editor: undefined }));

    expect(closeMicrophone).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(getButton()).toBeDisabled();
  });
});
