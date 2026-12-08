import {
  TreeViewMoveModeEnum,
  VariantType,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import {
  UseMutationOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { APIError, errorCauses, fetchAPI } from '@/api';
import { KEY_LIST_DOC_CHILDREN } from '@/docs/doc-tree/api/useDocChildren';
import { KEY_DOC_TREE } from '@/docs/doc-tree/api/useDocTree';

import { KEY_DOC } from './useDoc';
import { KEY_LIST_DOC } from './useDocs';

export type MoveDocParam = {
  sourceDocumentId: string;
  targetDocumentId: string;
  position: TreeViewMoveModeEnum;
  skipTreeInvalidation?: boolean;
};

export const moveDoc = async ({
  sourceDocumentId,
  targetDocumentId,
  position,
}: MoveDocParam): Promise<void> => {
  const response = await fetchAPI(`documents/${sourceDocumentId}/move/`, {
    method: 'POST',
    body: JSON.stringify({
      target_document_id: targetDocumentId,
      position,
    }),
  });

  if (!response.ok) {
    throw new APIError('Failed to move the doc', await errorCauses(response));
  }

  return response.json() as Promise<void>;
};

type UseMoveDocOptions = UseMutationOptions<void, APIError, MoveDocParam>;

export function useMoveDoc(options?: UseMoveDocOptions) {
  const queryClient = useQueryClient();
  const { toast } = useToastProvider();
  const { t } = useTranslation();

  return useMutation<void, APIError, MoveDocParam>({
    mutationFn: moveDoc,
    ...options,
    onSuccess(data, variables, onMutateResult, context) {
      void queryClient.invalidateQueries({ queryKey: [KEY_LIST_DOC] });
      void queryClient.invalidateQueries({ queryKey: [KEY_DOC] });
      void queryClient.invalidateQueries({ queryKey: [KEY_LIST_DOC_CHILDREN] });
      if (!variables.skipTreeInvalidation) {
        void queryClient.invalidateQueries({ queryKey: [KEY_DOC_TREE] });
      }

      if (options?.onSuccess) {
        void options.onSuccess(data, variables, onMutateResult, context);
      }
    },
    onError(error, variables, onMutateResult, context) {
      // The backend says why a move is refused, in the user's language
      toast(
        error.cause?.length
          ? error.cause.join(' ')
          : t('An error occurred while moving the document.', {
              description: 'Toast shown when moving a document failed',
            }),
        VariantType.ERROR,
      );

      void options?.onError?.(error, variables, onMutateResult, context);
    },
  });
}
