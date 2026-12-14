import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { EMBEDDED_COOKIE_PROBE_URL } from '../../conf';
import {
  checkProbeCookie,
  runCookieProbe,
  setProbeCookie,
} from '../cookieProbe';

describe('cookieProbe', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  describe('setProbeCookie', () => {
    it('returns true when the set step responds ok, sending credentials', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });

      await expect(setProbeCookie()).resolves.toBe(true);

      const calls = fetchMock.callHistory.calls(
        `${EMBEDDED_COOKIE_PROBE_URL}?step=set`,
      );
      expect(calls.length).toBe(1);
      expect(calls[0].options?.credentials).toBe('include');
    });

    it('returns false when the set step responds with an error status', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 500 });

      await expect(setProbeCookie()).resolves.toBe(false);
    });

    it('returns false when the request throws (network error)', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, {
        throws: new TypeError('network error'),
      });

      await expect(setProbeCookie()).resolves.toBe(false);
    });
  });

  describe('checkProbeCookie', () => {
    it('returns true when the check step reports ok: true', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        body: { ok: true },
      });

      await expect(checkProbeCookie()).resolves.toBe(true);

      const calls = fetchMock.callHistory.calls(
        `${EMBEDDED_COOKIE_PROBE_URL}?step=check`,
      );
      expect(calls[0].options?.credentials).toBe('include');
    });

    it('returns false when the check step reports ok: false', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        body: { ok: false },
      });

      await expect(checkProbeCookie()).resolves.toBe(false);
    });

    it('returns false when the check step responds with an error status, whatever its body', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        status: 403,
        body: { ok: true },
      });

      await expect(checkProbeCookie()).resolves.toBe(false);
    });

    it('returns false when the request throws', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        throws: new TypeError('network error'),
      });

      await expect(checkProbeCookie()).resolves.toBe(false);
    });
  });

  describe('runCookieProbe', () => {
    it('runs set then check and returns true when both succeed', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        body: { ok: true },
      });

      await expect(runCookieProbe()).resolves.toBe(true);
      expect(
        fetchMock.callHistory.calls(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`)
          .length,
      ).toBe(1);
      expect(
        fetchMock.callHistory.calls(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`)
          .length,
      ).toBe(1);
    });

    it('does not call the check step when set already failed', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 500 });
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        body: { ok: true },
      });

      await expect(runCookieProbe()).resolves.toBe(false);
      expect(
        fetchMock.callHistory.calls(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`)
          .length,
      ).toBe(0);
    });

    it('returns false when set succeeds but check fails', async () => {
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=set`, { status: 200 });
      fetchMock.get(`${EMBEDDED_COOKIE_PROBE_URL}?step=check`, {
        body: { ok: false },
      });

      await expect(runCookieProbe()).resolves.toBe(false);
    });
  });
});
