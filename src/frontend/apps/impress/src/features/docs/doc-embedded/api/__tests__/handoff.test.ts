import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { EMBEDDED_SESSION_URL } from '../../conf';
import { exchangeHandoff } from '../handoff';

describe('exchangeHandoff', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('posts the code to the documented session endpoint', async () => {
    fetchMock.post(EMBEDDED_SESSION_URL, { status: 200, body: { ok: true } });

    await expect(exchangeHandoff('some-code')).resolves.toBeUndefined();

    const calls = fetchMock.callHistory.calls();
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe(EMBEDDED_SESSION_URL);
    expect(calls[0].options.body).toBe(JSON.stringify({ code: 'some-code' }));
  });

  it('rejects when the code is invalid, expired or already used', async () => {
    fetchMock.post(EMBEDDED_SESSION_URL, {
      status: 400,
      body: { error: 'invalid_code' },
    });

    await expect(exchangeHandoff('used-code')).rejects.toBeTruthy();
  });
});
