import * as Y from '@y/y';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocalPersistence } from '../localPersistence';

/** The `updates` store of one database, shared by every tab of a document. */
const records = new Map<number, Uint8Array>();
let nextKey = 1;
const failNextAdd = { value: false };
const failNextGetAll = { value: false };
const failNextTransaction = { value: false };

const add = (value: Uint8Array) => {
  if (failNextAdd.value) {
    failNextAdd.value = false;
    return Promise.reject(new Error('QuotaExceededError'));
  }
  records.set(nextKey, value);
  return Promise.resolve(nextKey++);
};
const getAll = () =>
  Promise.resolve(
    [...records.keys()].sort((a, b) => a - b).map((key) => records.get(key)!),
  );

/** Like IndexedDB, a failed request aborts the transaction: done rejects. */
const transaction = () => {
  let abort: (error: Error) => void = () => {};
  let commit: () => void = () => {};
  const done = new Promise<void>((resolve, reject) => {
    commit = resolve;
    abort = reject;
  });
  return {
    store: {
      add: (value: Uint8Array) => {
        if (failNextTransaction.value) {
          failNextTransaction.value = false;
          const error = new Error('QuotaExceededError');
          abort(error);
          return Promise.reject(error);
        }
        return add(value);
      },
      getAll,
      delete: ({ key, open }: { key: number; open: boolean }) => {
        [...records.keys()]
          .filter((k) => (open ? k < key : k <= key))
          .forEach((k) => records.delete(k));
        commit();
        return Promise.resolve();
      },
    },
    done,
  };
};

vi.mock('idb', () => ({
  openDB: () =>
    Promise.resolve({
      add: (_store: string, value: Uint8Array) => add(value),
      getAll: () => {
        if (failNextGetAll.value) {
          failNextGetAll.value = false;
          return Promise.reject(new Error('UnknownError'));
        }
        return getAll();
      },
      transaction,
      close: vi.fn(),
    }),
}));

const textUpdate = (text: string) => {
  const doc = new Y.Doc();
  doc.get('content').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};

/** A document opened from what the database holds now. */
const reopen = async () => {
  const doc = new Y.Doc();
  const persistence = new LocalPersistence('doc-id', doc, () => {});
  await persistence.destroy();
  return doc.get('content').toString();
};

const open = async (doc: Y.Doc) => {
  const synced = vi.fn();
  const persistence = new LocalPersistence('doc-id', doc, synced);
  await vi.waitFor(() => expect(synced).toHaveBeenCalled());
  return persistence;
};

beforeEach(() => {
  records.clear();
  nextKey = 1;
  failNextAdd.value = false;
  failNextGetAll.value = false;
  failNextTransaction.value = false;
  vi.stubGlobal('IDBKeyRange', {
    upperBound: (key: number, open = false) => ({ key, open }),
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LocalPersistence', () => {
  it('keeps the updates of another tab when it compacts the log', async () => {
    // a log about to be compacted
    for (let i = 0; i < 499; i++) {
      records.set(nextKey++, new Uint8Array([0, 0]));
    }
    const doc = new Y.Doc();
    const persistence = await open(doc);

    // another tab of the same document saves an edit this one never applies
    await add(textUpdate('other tab '));

    doc.get('content').insert(0, 'this tab');
    await persistence.destroy();

    expect(records.size).toBe(1);
    const text = await reopen();
    expect(text).toContain('other tab ');
    expect(text).toContain('this tab');
  });

  it('saves an update whose write failed with the next one', async () => {
    const doc = new Y.Doc();
    const persistence = await open(doc);

    failNextAdd.value = true;
    doc.get('content').insert(0, 'first ');
    // the next write succeeds and carries the first update too
    doc.get('content').insert(6, 'second');
    await persistence.destroy();

    expect(await reopen()).toBe('first second');
  });

  it('saves on destroy an update whose write failed', async () => {
    const doc = new Y.Doc();
    const persistence = await open(doc);

    failNextAdd.value = true;
    doc.get('content').insert(0, 'last edit');
    await persistence.destroy();

    expect(await reopen()).toBe('last edit');
  });

  it('saves the edits made while opening when the read fails', async () => {
    const doc = new Y.Doc();
    failNextGetAll.value = true;
    const persistence = new LocalPersistence('doc-id', doc, () => {});
    // made before the database is open
    doc.get('content').insert(0, 'early edit');
    await persistence.destroy();

    expect(await reopen()).toBe('early edit');
  });

  it('keeps the log when the compaction fails', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    for (let i = 0; i < 499; i++) {
      records.set(nextKey++, new Uint8Array([0, 0]));
    }
    const doc = new Y.Doc();
    const persistence = await open(doc);

    failNextTransaction.value = true;
    doc.get('content').insert(0, 'this tab');
    await persistence.destroy();
    await new Promise((resolve) => setTimeout(resolve));
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(records.size).toBe(500);
    expect(await reopen()).toBe('this tab');
  });
});
