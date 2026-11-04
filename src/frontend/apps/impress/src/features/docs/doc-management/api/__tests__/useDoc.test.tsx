import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexeddbPersistence } from 'y-indexeddb';

import { useProviderStore } from '../../stores/useProviderStore';
import { getDoc } from '../useDoc';

const forgetLocalDocMock = vi.fn();
vi.mock('../../localDocs', () => ({
  forgetLocalDoc: (docId: string) => forgetLocalDocMock(docId),
  rememberLocalDoc: vi.fn(),
}));

const DOC_URL = 'http://test.jest/api/v1.0/documents/doc-id/';

const persist = (name: string | undefined) =>
  useProviderStore.setState({
    persistence: name
      ? ({ name } as unknown as IndexeddbPersistence)
      : undefined,
  });

describe('getDoc', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    forgetLocalDocMock.mockClear();
    persist(undefined);
  });

  it('drops the local copy of a refused doc', async () => {
    fetchMock.get(DOC_URL, 403);

    await expect(getDoc({ id: 'doc-id' })).rejects.toThrow();

    expect(forgetLocalDocMock).toHaveBeenCalledWith('doc-id');
  });

  it('waits for the editor of the refused doc to release its copy', async () => {
    fetchMock.get(DOC_URL, 403);
    persist('doc-id');

    await expect(getDoc({ id: 'doc-id' })).rejects.toThrow();
    expect(forgetLocalDocMock).not.toHaveBeenCalled();

    persist(undefined);
    expect(forgetLocalDocMock).toHaveBeenCalledExactlyOnceWith('doc-id');

    // the subscription is gone once it has run
    persist('doc-id');
    persist(undefined);
    expect(forgetLocalDocMock).toHaveBeenCalledOnce();
  });

  it('does not wait for the editor of another doc', async () => {
    fetchMock.get(DOC_URL, 403);
    persist('other-doc-id');

    await expect(getDoc({ id: 'doc-id' })).rejects.toThrow();

    expect(forgetLocalDocMock).toHaveBeenCalledWith('doc-id');
  });

  it.each([401, 404, 500])('keeps the local copy on a %s', async (status) => {
    fetchMock.get(DOC_URL, status);

    await expect(getDoc({ id: 'doc-id' })).rejects.toThrow();

    expect(forgetLocalDocMock).not.toHaveBeenCalled();
  });
});
