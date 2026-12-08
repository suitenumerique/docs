import { TreeViewMoveModeEnum } from '@gouvfr-lasuite/ui-components';
import { renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { useMoveDoc } from '../useMoveDoc';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
}));

vi.mock('@gouvfr-lasuite/ui-components', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@gouvfr-lasuite/ui-components')>();

  return {
    ...actual,
    useToastProvider: () => ({ toast: mocks.toast }),
  };
});

const MOVE_URL = 'http://test.jest/api/v1.0/documents/doc-id/move/';

describe('useMoveDoc', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    mocks.toast.mockReset();
  });

  it.each([
    [
      'the reason the backend gives',
      { status: 403, body: { detail: 'Only an owner can move it.' } },
      'Only an owner can move it.',
    ],
    [
      'a generic message without a reason',
      { status: 500, body: 'Server error' },
      'An error occurred while moving the document.',
    ],
  ])('toasts %s when the move fails', async (_label, response, message) => {
    fetchMock.post(MOVE_URL, response);
    const onError = vi.fn();

    const { result } = renderHook(() => useMoveDoc({ onError }), {
      wrapper: AppWrapper,
    });
    result.current.mutate({
      sourceDocumentId: 'doc-id',
      targetDocumentId: 'target-id',
      position: TreeViewMoveModeEnum.FIRST_CHILD,
    });

    await waitFor(() => {
      expect(onError).toHaveBeenCalled();
    });
    expect(mocks.toast).toHaveBeenCalledWith(message, 'error');
  });
});
