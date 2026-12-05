import { TreeViewMoveModeEnum } from '@gouvfr-lasuite/ui-components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { KEY_LIST_SEARCH_DOC } from '@/docs/doc-search/api/useSearchDocs';

import { useMoveDoc } from '../useMoveDoc';

describe('useMoveDoc', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('invalidates the search cache so a moved document is no longer hidden', async () => {
    fetchMock.post('http://test.jest/api/v1.0/documents/source-id/move/', {
      status: 201,
      body: {},
    });

    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useMoveDoc(), { wrapper });
    result.current.mutate({
      sourceDocumentId: 'source-id',
      targetDocumentId: 'target-id',
      position: TreeViewMoveModeEnum.FIRST_CHILD,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    // The cached path of a moved document is stale; the move dialog hides what
    // still looks like a descendant of the source, so the cache must go.
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: [KEY_LIST_SEARCH_DOC],
    });
  });
});
