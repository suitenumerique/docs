import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { KEY_DOC } from '../useDoc';
import { useImportDoc } from '../useImportDoc';

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));

vi.mock('@gouvfr-lasuite/ui-components', async () => {
  const actual = await vi.importActual<any>('@gouvfr-lasuite/ui-components');
  return {
    ...actual,
    useToastProvider: () => ({ toast: mockToast }),
  };
});

vi.mock('@/core', async () => {
  const actual = await vi.importActual<any>('@/core');
  return {
    ...actual,
    useConfig: () => ({
      data: { CONVERSION_FILE_EXTENSIONS_ALLOWED: ['.docx', '.md'] },
    }),
  };
});

const uploadUrl = 'http://test.jest/api/v1.0/documents/';
const createFile = () =>
  new File(['content'], 'my-document.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

describe('useImportDoc', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  const renderUseImportDoc = () =>
    renderHook(() => useImportDoc(), { wrapper: AppWrapper }).result;

  it('creates a root doc when no parent is given', async () => {
    fetchMock.post(uploadUrl, {
      status: 201,
      body: { id: 'doc-id', title: 'my-document' },
    });

    const result = renderUseImportDoc();
    result.current.mutate([createFile(), 'application/octet-stream']);

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(fetchMock.callHistory.called(uploadUrl)).toBe(true);
  });

  it('creates a sub-doc of the given parent and refreshes it', async () => {
    const childrenUrl =
      'http://test.jest/api/v1.0/documents/parent-id/children/';
    fetchMock.post(childrenUrl, {
      status: 201,
      body: { id: 'child-id', title: 'my-document' },
    });

    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useImportDoc(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });
    result.current.mutate([
      createFile(),
      'application/octet-stream',
      'parent-id',
    ]);

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(fetchMock.callHistory.called(childrenUrl)).toBe(true);
    expect(fetchMock.callHistory.called(uploadUrl)).toBe(false);
    // The cached parent holds a stale `numchild`
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: [KEY_DOC, { id: 'parent-id' }],
    });
    expect(mockToast).toHaveBeenCalledWith(
      'The document "my-document" has been successfully imported',
      'success',
    );
  });

  it('shows an unsupported media type message on a 415 response', async () => {
    fetchMock.post(uploadUrl, { status: 415, body: {} });

    const result = renderUseImportDoc();
    result.current.mutate([createFile(), 'application/octet-stream']);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalled();
    });

    expect(mockToast).toHaveBeenCalledWith(
      'The document "my-document.docx" import has failed (only .docx, .md files are allowed)',
      'error',
    );
  });

  it('shows an unprocessable content message on a 422 response', async () => {
    fetchMock.post(uploadUrl, { status: 422, body: {} });

    const result = renderUseImportDoc();
    result.current.mutate([createFile(), 'application/octet-stream']);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalled();
    });

    expect(mockToast).toHaveBeenCalledWith(
      'The import of the document « my-document.docx » failed because something is wrong with the file.',
      'error',
    );
  });

  it('shows a technical issue message on a 500 response', async () => {
    fetchMock.post(uploadUrl, { status: 500, body: {} });

    const result = renderUseImportDoc();
    result.current.mutate([createFile(), 'application/octet-stream']);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalled();
    });

    expect(mockToast).toHaveBeenCalledWith(
      'The import of the document « my-document.docx » failed due to a technical issue',
      'error',
    );
  });

  it('shows the generic message on other error statuses', async () => {
    fetchMock.post(uploadUrl, { status: 400, body: {} });

    const result = renderUseImportDoc();
    result.current.mutate([createFile(), 'application/octet-stream']);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalled();
    });

    expect(mockToast).toHaveBeenCalledWith(
      'The document "my-document.docx" import has failed',
      'error',
    );
  });
});
