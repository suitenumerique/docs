import { act, renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { useHandoffExchange } from '../hooks/useHandoffExchange';

describe('useHandoffExchange', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('starts idle', () => {
    const { result } = renderHook(() => useHandoffExchange());

    expect(result.current.isExchanging).toBe(false);
    expect(result.current.isSuccess).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('reports an error without calling the API when the code is empty', async () => {
    const { result } = renderHook(() => useHandoffExchange());

    await act(async () => {
      await result.current.exchange('');
    });

    expect(result.current.error).toBe('Missing code.');
    expect(result.current.isSuccess).toBe(false);
    expect(fetchMock.callHistory.calls().length).toBe(0);
  });

  it('transitions to success when the exchange resolves', async () => {
    fetchMock.post('*', { status: 200 });

    const { result } = renderHook(() => useHandoffExchange());

    await act(async () => {
      await result.current.exchange('a-valid-code');
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.isExchanging).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('transitions to an error state when the exchange rejects (e.g. unknown/expired code)', async () => {
    fetchMock.post('*', { status: 404 });

    const { result } = renderHook(() => useHandoffExchange());

    await act(async () => {
      await result.current.exchange('unknown-code');
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(false);
    });
    expect(result.current.error).toBeTruthy();
    expect(result.current.isExchanging).toBe(false);
  });

  it('is exchanging while the request is in flight', async () => {
    fetchMock.post('*', { status: 200 }, { delay: 50 });
    const { result } = renderHook(() => useHandoffExchange());

    let exchanging: Promise<void>;
    act(() => {
      exchanging = result.current.exchange('a-valid-code');
    });

    await waitFor(() => {
      expect(result.current.isExchanging).toBe(true);
    });
    expect(result.current.isSuccess).toBe(false);

    await act(async () => {
      await exchanging;
    });
    expect(result.current.isExchanging).toBe(false);
    expect(result.current.isSuccess).toBe(true);
  });
});
