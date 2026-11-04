import { UseQueryOptions, useQuery } from '@tanstack/react-query';

import { APIError, errorCauses, fetchAPI } from '@/api';

import { forgetLocalDoc } from '../localDocs';
import { useProviderStore } from '../stores/useProviderStore';
import { Doc } from '../types';

export type DocParams = {
  id: string;
};

/**
 * The backend refused the document: drop the copy kept for offline use. When
 * this tab is editing it, wait until its persistence is destroyed (the editor
 * unmounting), as the delete would close the connection it still writes to.
 */
const forgetRefusedDoc = (id: string) => {
  const isPersisted = () =>
    useProviderStore.getState().persistence?.name === id;

  if (!isPersisted()) {
    void forgetLocalDoc(id);
    return;
  }

  const unsubscribe = useProviderStore.subscribe(() => {
    if (!isPersisted()) {
      unsubscribe();
      void forgetLocalDoc(id);
    }
  });
};

export const getDoc = async ({ id }: DocParams): Promise<Doc> => {
  const response = await fetchAPI(`documents/${id}/`);

  if (!response.ok) {
    if (response.status === 403) {
      forgetRefusedDoc(id);
    }
    throw new APIError('Failed to get the doc', await errorCauses(response));
  }

  return response.json() as Promise<Doc>;
};

export const KEY_DOC = 'doc';

export function useDoc(
  param: DocParams,
  queryConfig?: UseQueryOptions<Doc, APIError, Doc>,
) {
  return useQuery<Doc, APIError, Doc>({
    queryKey: queryConfig?.queryKey ?? [KEY_DOC, param],
    queryFn: () => getDoc(param),
    ...queryConfig,
  });
}
