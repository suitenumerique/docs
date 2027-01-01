import {
  CunninghamProvider,
  TreeContextType,
  TreeProvider,
  useTreeContext,
} from '@gouvfr-lasuite/ui-components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Doc, LinkReach, LinkRole } from '@/docs/doc-management';
import { KEY_DOC_TREE } from '@/docs/doc-tree/api/useDocTree';

import { useUpdateDocLink } from '../useUpdateDocLink';

const buildDoc = (id: string, numchild: number, children: Doc[] = []) =>
  ({ id, numchild, childrenCount: numchild, children }) as unknown as Doc;

/** A tree holding a root doc with one sub-doc, and the hook under test. */
const setup = () => {
  const queryClient = new QueryClient();
  const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: PropsWithChildren) => (
    <CunninghamProvider theme="default">
      <TreeProvider initialTreeData={[]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </TreeProvider>
    </CunninghamProvider>
  );
  const { result } = renderHook(
    () => ({
      tree: useTreeContext<Doc>() as TreeContextType<Doc>,
      mutation: useUpdateDocLink(),
    }),
    { wrapper },
  );

  const child = buildDoc('child', 0);
  act(() => {
    result.current.tree.setRoot(buildDoc('root', 1, [child]));
    result.current.tree.treeData.resetTree([child]);
  });

  return { result, invalidateQueries };
};

const mockLinkUpdate = (docId: string) =>
  fetchMock.put(
    `http://test.jest/api/v1.0/documents/${docId}/link-configuration/`,
    { body: { link_reach: LinkReach.PUBLIC, link_role: LinkRole.READER } },
  );

describe('useUpdateDocLink', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('reloads the tree when the doc has sub-docs, which inherit the link', async () => {
    mockLinkUpdate('root');
    const { result, invalidateQueries } = setup();

    result.current.mutation.mutate({
      id: 'root',
      link_reach: LinkReach.PUBLIC,
    });

    await waitFor(() => {
      expect(result.current.mutation.isSuccess).toBe(true);
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: [KEY_DOC_TREE],
    });
  });

  it('only updates the doc in the tree when it has no sub-doc', async () => {
    mockLinkUpdate('child');
    const { result, invalidateQueries } = setup();

    result.current.mutation.mutate({
      id: 'child',
      link_reach: LinkReach.PUBLIC,
    });

    await waitFor(() => {
      expect(result.current.mutation.isSuccess).toBe(true);
    });
    expect(invalidateQueries).not.toHaveBeenCalledWith({
      queryKey: [KEY_DOC_TREE],
    });
    expect(result.current.tree.treeData.getNode('child')).toMatchObject({
      computed_link_reach: LinkReach.PUBLIC,
      computed_link_role: LinkRole.READER,
    });
  });
});
