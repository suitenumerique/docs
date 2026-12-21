import fetchMock from 'fetch-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getConfig } from '../useConfig';

describe('getConfig', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the config when localStorage is blocked', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    fetchMock.get('http://test.jest/api/v1.0/config/', {
      LANGUAGE_CODE: 'fr-fr',
    });

    await expect(getConfig()).resolves.toMatchObject({
      LANGUAGE_CODE: 'fr-fr',
    });
  });

  it('returns the config when localStorage is full', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException(
        'The quota has been exceeded.',
        'QuotaExceededError',
      );
    });
    fetchMock.get('http://test.jest/api/v1.0/config/', {
      LANGUAGE_CODE: 'fr-fr',
    });

    await expect(getConfig()).resolves.toMatchObject({
      LANGUAGE_CODE: 'fr-fr',
    });
  });
});
