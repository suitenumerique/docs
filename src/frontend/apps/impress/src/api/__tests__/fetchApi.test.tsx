import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { fetchAPI, isSafeApiPath } from '@/api';

describe('fetchAPI', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('adds correctly the basename', () => {
    fetchMock.route('http://test.jest/api/v1.0/some/url', 200);

    void fetchAPI('some/url');

    expect(fetchMock.callHistory.lastCall()?.url).toEqual(
      'http://test.jest/api/v1.0/some/url',
    );
  });

  it('adds the credentials automatically', () => {
    fetchMock.route('http://test.jest/api/v1.0/some/url', 200);

    void fetchAPI('some/url', { method: 'POST', body: 'some body' });

    expect(fetchMock.callHistory.lastCall()?.args[1]).toEqual({
      method: 'POST',
      body: 'some body',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  });

  it('check the versioning', () => {
    fetchMock.route('http://test.jest/api/v2.0/some/url', 200);

    void fetchAPI('some/url', {}, '2.0');

    expect(fetchMock.callHistory.lastCall()?.url).toEqual(
      'http://test.jest/api/v2.0/some/url',
    );
  });

  it('removes Content-Type header when withoutContentType is true', async () => {
    fetchMock.route('http://test.jest/api/v1.0/some/url', 200);

    await fetchAPI('some/url', { withoutContentType: true });

    const options = fetchMock.callHistory.lastCall()?.options;
    expect(options?.headers).not.toHaveProperty('Content-Type');
  });

  it.each([
    'documents/123/threads/../../../media/123/attachments/1.json',
    'documents/123/threads/..',
    'documents/./threads/',
    'documents/123/threads/%2e%2e/%2E%2E/users/me/',
    'documents/123/threads/.%2e/users/me/',
    'documents/123/threads/%252e%252e/users/me/',
    'documents/123/threads/..%2F..%2Fusers/me/',
    'documents/123/threads/..\\..\\users/me/',
    'documents/123/threads/.\t./users/me/',
    'documents/123/threads/.\n./users/me/',
    'documents/123/threads/%E0%A4%A/',
  ])('refuses the path %j without calling the API', async (input) => {
    fetchMock.route('*', 200);

    await expect(fetchAPI(input, { method: 'DELETE' })).rejects.toMatchObject({
      name: 'APIError',
      status: 400,
    });
    expect(fetchMock.callHistory.calls()).toHaveLength(0);
  });

  it('accepts dots that are not a whole segment and leaves the query alone', async () => {
    fetchMock.route('*', 200);

    await fetchAPI('documents/my.doc/file..name/?next=../a/..&q=%2e%2e');

    expect(fetchMock.callHistory.lastCall()?.url).toEqual(
      'http://test.jest/api/v1.0/documents/my.doc/file..name/?next=../a/..&q=%2e%2e',
    );
  });
});

describe('isSafeApiPath', () => {
  it.each([
    ['documents/', true],
    ['documents/0b6f2e3c-9d8f-4a26-8a3e-3c2e0d2b4b11/threads/', true],
    ['documents/?page=2&title=..', true],
    ['documents/#..', true],
    ['../users/me/', false],
    ['documents/%2e/', false],
    ['documents/%2F/', false],
  ])('%j is safe: %s', (input, expected) => {
    expect(isSafeApiPath(input)).toBe(expected);
  });
});
