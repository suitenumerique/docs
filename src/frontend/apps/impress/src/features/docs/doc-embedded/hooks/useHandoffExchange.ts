/**
 * Hand-off exchange hook.
 *
 * Exchanges a single-use hand-off code and reports the outcome. Used by the
 * entry page once opened in a new tab, when the browser drops the partitioned
 * session cookie in the iframe of the embedding application.
 */

import { useMemo, useState } from 'react';

import { exchangeHandoff } from '../api/handoff';

type ExchangeState =
  | { status: 'idle' }
  | { status: 'exchanging' }
  | { status: 'success' }
  | { status: 'error'; message?: string };

export const useHandoffExchange = () => {
  const [state, setState] = useState<ExchangeState>({ status: 'idle' });

  const exchange = useMemo(
    () => async (code: string) => {
      if (!code) {
        setState({ status: 'error', message: 'Missing code.' });
        return;
      }

      setState({ status: 'exchanging' });
      try {
        await exchangeHandoff(code);
        setState({ status: 'success' });
      } catch (error) {
        setState({
          status: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Hand-off exchange failed.',
        });
      }
    },
    [],
  );

  return {
    exchange,
    isExchanging: state.status === 'exchanging',
    isSuccess: state.status === 'success',
    error: state.status === 'error' ? state.message : null,
  };
};
