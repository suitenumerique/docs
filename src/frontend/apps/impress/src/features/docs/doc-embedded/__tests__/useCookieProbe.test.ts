import { renderHook, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { EMBEDDED_COOKIE_PROBE_URL } from '../conf';
import { useCookieProbe } from '../hooks/useCookieProbe';

describe('useCookieProbe', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('starts as checking and resolves to ok: true when both probe steps succeed', async () => {
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      body: { ok: true },
    });

    const { result } = renderHook(() => useCookieProbe(true));

    expect(result.current.checking).toBe(true);
    expect(result.current.ok).toBeNull();

    await waitFor(() => {
      expect(result.current.checking).toBe(false);
    });
    expect(result.current.ok).toBe(true);
  });

  it('resolves to ok: false when the probe fails', async () => {
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 500 });
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      body: { ok: true },
    });

    const { result } = renderHook(() => useCookieProbe(true));

    await waitFor(() => {
      expect(result.current.checking).toBe(false);
    });
    expect(result.current.ok).toBe(false);
  });

  it('does not run the probe and reports checking: false when disabled', () => {
    const { result } = renderHook(() => useCookieProbe(false));

    expect(result.current.checking).toBe(false);
    expect(result.current.ok).toBeNull();
    expect(
      fetchMock.callHistory.calls(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`)
        .length,
    ).toBe(0);
  });

  it('runs the probe by default', async () => {
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      body: { ok: true },
    });

    const { result } = renderHook(() => useCookieProbe());

    await waitFor(() => {
      expect(result.current.ok).toBe(true);
    });
  });

  it('runs the probe when it gets enabled', async () => {
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      body: { ok: true },
    });

    const { result, rerender } = renderHook(
      ({ enabled }) => useCookieProbe(enabled),
      { initialProps: { enabled: false } },
    );
    expect(result.current.checking).toBe(false);

    rerender({ enabled: true });
    expect(result.current.checking).toBe(true);

    await waitFor(() => {
      expect(result.current.ok).toBe(true);
    });
    expect(result.current.checking).toBe(false);
  });

  it('ignores an answer that comes after the probe was disabled', async () => {
    fetchMock.get(
      `${EMBEDDED_COOKIE_PROBE_URL}?step=set`,
      { status: 200 },
      { delay: 30 },
    );
    fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
      body: { ok: true },
    });

    const { result, rerender } = renderHook(
      ({ enabled }) => useCookieProbe(enabled),
      { initialProps: { enabled: true } },
    );
    rerender({ enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(result.current.ok).toBeNull();
  });
});
