/**
 * New-tab hand-off exchange.
 *
 * `POST /api/v1.0/embedded/session/ {code}` consumes a single-use hand-off
 * code created by the embedding application and opens a first-party session
 * (the response sets the session cookie on the top-level navigation, where
 * partitioned cookies are not required). The entry page calls it once opened
 * in a new tab.
 */

import { APIError, errorCauses, fetchAPI } from '@/api';

/**
 * Exchange a hand-off `code` for a first-party session.
 *
 * Resolves when the exchange succeeded. Rejects with an `APIError` when the
 * code is missing, unknown, expired or already consumed.
 */
export const exchangeHandoff = async (code: string): Promise<void> => {
  const response = await fetchAPI('embedded/session/', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

  if (!response.ok) {
    throw new APIError(
      'Failed to exchange the hand-off code',
      await errorCauses(response),
    );
  }
};
