import { APIError, errorCauses, fetchAPI } from '@/api';
import { User } from '@/features/auth';

export type DocAuthor = Pick<User, 'id' | 'full_name' | 'short_name'>;

/**
 * The users who edited a document between two moments (unix milliseconds), read
 * by the backend from its history and bounded to what the user may see of it.
 * An author missing from the answer (a deleted user) stays unknown.
 */
export const getDocAuthors = async (
  docId: string,
  window: { from: number; to: number },
): Promise<DocAuthor[]> => {
  const response = await fetchAPI(
    `documents/${docId}/authors/?from=${window.from}&to=${window.to}`,
  );

  if (!response.ok) {
    throw new APIError(
      'Failed to get the doc authors',
      await errorCauses(response),
    );
  }

  return (await response.json()) as DocAuthor[];
};
