import { QueryClient } from '@tanstack/react-query';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDocsVersionStorage,
  getVersionIdBefore,
} from '../createDocsVersionStorage';

type StorageOptions = Parameters<typeof createDocsVersionStorage>[0];

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('createDocsVersionStorage', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let doc: Y.Doc;

  const createStorage = (options: Partial<StorageOptions> = {}) =>
    createDocsVersionStorage({
      target: {
        serverUrl: 'https://example.test/collaboration',
        org: 'org-name',
      },
      docId: 'doc-id',
      fragment: doc.get('document-store'),
      granularityMs: 60_000,
      queryClient: new QueryClient(),
      settleDelayMs: 0,
      ...options,
    });

  beforeEach(() => {
    doc = new Y.Doc();
    doc.get('document-store').insert(0, ['current']);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    doc.destroy();
    vi.unstubAllGlobals();
  });

  it('speaks json only, with the session cookie, on every request', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.includes('/activity/')) {
        return jsonResponse({ activity: [{ from: 200, to: 250, by: [] }] });
      }
      if (url.pathname.includes('/changeset/')) {
        return jsonResponse({
          ydoc: toBase64(Y.encodeStateAsUpdate(doc)),
          attributions: toBase64(Y.encodeContentMap(Y.createContentMap())),
        });
      }
      if (url.pathname.includes('/rollback/')) {
        return jsonResponse({ success: true });
      }
      return jsonResponse({ doc: toBase64(Y.encodeStateAsUpdate(doc)) });
    });
    const storage = createStorage();
    const signal = new AbortController().signal;

    expect((await storage.list(signal)).ok).toBe(true);
    expect((await storage.getContent('200-250', signal)).ok).toBe(true);
    expect(
      (
        await storage.getAttributions?.(
          { type: 'current' },
          '200-250',
          0,
          signal,
        )
      )?.ok,
    ).toBe(true);
    expect(await storage.restore?.('200-250')).toEqual({
      ok: true,
      value: undefined,
    });

    expect(fetchMock.mock.calls.length).toBeGreaterThan(5);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.credentials).toBe('include');
      expect(init?.headers).toMatchObject({ Accept: 'application/json' });
      if (init?.body !== undefined) {
        expect(typeof init.body).toBe('string');
      }
    }
  });

  it('lists the versions grouped across authors, and restores them', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.includes('/activity/')) {
        expect(Object.fromEntries(url.searchParams)).toMatchObject({
          versions: 'true',
          group: 'true',
          groupByUser: 'false',
          groupMaxGap: '60000',
          groupMaxDuration: '60000',
          groupExclude: 'system',
        });
        return jsonResponse({
          activity: [{ from: 200, to: 250, by: 'alice, bob' }],
        });
      }
      if (url.pathname.includes('/changeset/')) {
        return jsonResponse({ ydoc: toBase64(Y.encodeStateAsUpdate(doc)) });
      }
      if (url.pathname.includes('/rollback/')) {
        return jsonResponse({ success: true });
      }
      return jsonResponse({ doc: toBase64(Y.encodeStateAsUpdate(doc)) });
    });
    const storage = createStorage();
    const listed = await storage.list(new AbortController().signal);
    if (!listed.ok) {
      throw new Error('Expected history list');
    }
    expect(listed.value.snapshots.map(({ id, by }) => [id, by])).toEqual([
      ['200-250', ['alice', 'bob']],
    ]);
    expect(listed.value.nextCursor).toBeUndefined();

    expect(await storage.restore?.('200-250')).toEqual({
      ok: true,
      value: undefined,
    });
    const [changeset] = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/changeset/'),
    );
    expect(new URL(String(changeset[0])).searchParams.get('from')).toBe('251');
  });

  it('pages through the history with an opaque cursor', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.has('to')) {
        return jsonResponse({ activity: [{ from: 10, to: 20, by: [] }] });
      }
      // One more entry than the page holds: there is a next page
      const limit = Number(url.searchParams.get('limit'));
      return jsonResponse({
        activity: Array.from({ length: limit }, (_, index) => ({
          from: 10_000 - index * 100,
          to: 10_050 - index * 100,
          by: [],
        })),
      });
    });
    const storage = createStorage();
    const signal = new AbortController().signal;

    const first = await storage.list(signal);
    if (!first.ok) {
      throw new Error('Expected history list');
    }
    expect(first.value.snapshots).toHaveLength(50);
    expect(first.value.snapshots.at(-1)?.id).toBe('5100-5150');
    expect(first.value.nextCursor).toBeDefined();

    const second = await storage.list(signal, first.value.nextCursor);
    if (!second.ok) {
      throw new Error('Expected history list');
    }
    expect(second.value.snapshots.map(({ id }) => id)).toEqual(['10-20']);
    expect(second.value.nextCursor).toBeUndefined();
    const lastUrl = new URL(String(fetchMock.mock.calls.at(-1)?.[0]));
    expect(lastUrl.searchParams.get('to')).toBe('5099');
    expect(lastUrl.searchParams.get('limit')).toBe('51');
    expect(lastUrl.searchParams.get('groupExclude')).toBe('system');
  });

  it('gives the document just before a version as its baseline', () => {
    expect(getVersionIdBefore('200-250')).toBe('199-199');
    expect(getVersionIdBefore('0-250')).toBe('0-0');
    expect(() => getVersionIdBefore('start')).toThrow(
      'Invalid version timestamp',
    );
  });

  it.each([
    '',
    '250',
    'start',
    '0-',
    '-1',
    '-1-2',
    '0--1',
    '2-1',
    '1-2-3',
    '0.5-2',
    '0-2.5',
    '0-1e3',
    '0-0x10',
    '0-Infinity',
    'NaN-2',
    ' 0-2',
    '0-2 ',
    '0-2\n',
    '9007199254740992-9007199254740992',
    '0-9007199254740991',
    '0-9007199254740992',
  ])(
    'rejects malformed or unsafe ID %j before requesting history',
    async (id) => {
      await expect(createStorage().restore?.(id)).rejects.toThrow(
        'Invalid version timestamp',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(['0-0', '0-9007199254740990'])(
    'accepts the safe boundary ID %s',
    async (id) => {
      fetchMock.mockResolvedValue(jsonResponse({ error: 'forbidden' }, 403));
      expect(await createStorage().restore?.(id)).toEqual({
        ok: false,
        error: { type: 'forbidden' },
      });
      const from = new URL(String(fetchMock.mock.calls[0][0])).searchParams.get(
        'from',
      );
      expect(from).toBe(String(Number(id.split('-')[1]) + 1));
    },
  );

  it('preserves deleted editor descendants and other roots', async () => {
    const history = new Y.Doc();
    const server = new Y.Doc();
    try {
      const fragment = history.get('document-store');
      const child = new Y.Node();
      child.insert(0, ['deleted descendant']);
      fragment.insert(0, [child]);
      fragment.insert(1, ['current']);
      const editorIds = Y.createContentIdsFromUpdate(
        Y.encodeStateAsUpdate(history),
      ).inserts;
      history.get('comments').insert(0, ['keep comment']);
      const retained = Y.encodeStateAsUpdate(history);
      doc.destroy();
      doc = new Y.Doc();
      Y.applyUpdate(doc, retained);
      doc.get('document-store').delete(0, 1);
      // the server after the rollback: what the version held, inserted again
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
      const restoredChild = new Y.Node();
      restoredChild.insert(0, ['deleted descendant']);
      server.get('document-store').insert(0, [restoredChild]);
      server.get('metadata').setAttr('synced', true);
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ ydoc: toBase64(retained) }))
        .mockResolvedValueOnce(jsonResponse({ success: true }))
        .mockResolvedValueOnce(
          jsonResponse({ doc: toBase64(Y.encodeStateAsUpdate(server)) }),
        );

      const storage = createStorage();
      expect(await storage.restore?.('100-250')).toEqual({
        ok: true,
        value: undefined,
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const [changeset, rollback, current] = fetchMock.mock.calls;
      expect(String(changeset[0])).toBe(
        'https://example.test/collaboration/changeset/v1/org-name/doc-id?yjs=14&from=251&ydoc=true',
      );
      expect(String(rollback[0])).toBe(
        'https://example.test/collaboration/rollback/v1/org-name/doc-id?yjs=14',
      );
      expect(rollback[1]).toMatchObject({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const body = JSON.parse(String(rollback[1]?.body)) as {
        from: number;
        contentIds: string;
      };
      expect(body.from).toBe(251);
      expect(Y.decodeContentIds(fromBase64(body.contentIds))).toEqual({
        inserts: editorIds,
        deletes: editorIds,
      });
      expect(String(current[0])).toBe(
        'https://example.test/collaboration/ydoc/v1/org-name/doc-id?yjs=14',
      );
      for (const [, init] of fetchMock.mock.calls) {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
      }
      // the deleted descendant is back in the editor, beside the rest
      expect(doc.get('document-store').toJSON()).toEqual(
        history.get('document-store').toJSON(),
      );
      expect(doc.get('comments').toArray()).toEqual(['keep comment']);
      expect(doc.get('metadata').getAttr('synced')).toBe(true);
      expect(storage).not.toHaveProperty('create');
      expect(storage).not.toHaveProperty('rename');
      expect(storage).not.toHaveProperty('remove');
    } finally {
      history.destroy();
      server.destroy();
    }
  });

  it('stops before rollback when the bounded changeset is forbidden', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'forbidden' }, 403));
    expect(await createStorage().restore?.('100-250')).toEqual({
      ok: false,
      error: { type: 'forbidden' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves rollback conflicts without fetching or updating the live document', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ ydoc: toBase64(Y.encodeStateAsUpdate(doc)) }),
      )
      .mockResolvedValueOnce(jsonResponse({ error: 'conflict' }, 409));
    expect(await createStorage().restore?.('100-250')).toEqual({
      ok: false,
      error: { type: 'conflict' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(doc.get('document-store').toArray()).toEqual(['current']);
  });

  it('leaves the comments out of a version, its other formats in', async () => {
    const version = new Y.Doc({ gc: false });
    const text = version.get('document-store');
    text.insert(0, 'Commented', {
      'comment--abc': { threadId: 'thread-id', orphan: false },
    });
    text.insert(text.length, ' italic', { italic: {} });
    text.insert(text.length, ' deleted');
    text.delete(text.length - 8, 8);
    fetchMock.mockResolvedValue(
      jsonResponse({ ydoc: toBase64(Y.encodeStateAsUpdate(version)) }),
    );

    const content = await createStorage().getContent(
      '200-250',
      new AbortController().signal,
    );

    if (!content.ok) {
      throw new Error('The version should load');
    }
    const shown = new Y.Doc({ gc: false });
    Y.applyUpdateV2(shown, content.value);
    expect(shown.get('document-store').toDelta().toJSON()).toEqual({
      type: 'delta',
      children: [
        { type: 'insert', insert: 'Commented' },
        { type: 'insert', insert: ' italic', format: { italic: {} } },
      ],
    });
    // What a version deleted is kept, to be shown as deleted
    const strings = [...shown.store.clients.values()]
      .flat()
      .filter((struct) => struct instanceof Y.Item && struct.deleted)
      .map((item) => (item as Y.Item).content)
      .filter((part) => part instanceof Y.ContentString)
      .map((part) => part.str);
    expect(strings).toContain(' deleted');
  });

  it('fetches a version once, the past of a document never changes', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({
        ydoc: toBase64(Y.encodeStateAsUpdate(doc)),
        attributions: toBase64(Y.encodeContentMap(Y.createContentMap())),
      }),
    );
    const storage = createStorage();
    const signal = new AbortController().signal;
    const selection = { type: 'snapshot', id: '200-250' } as const;

    for (let i = 0; i < 2; i++) {
      expect((await storage.getContent('200-250', signal)).ok).toBe(true);
      await storage.getAttributions?.(selection, '100-150', 0, signal);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Up to Current, the changes go on
    await storage.getAttributions?.({ type: 'current' }, '100-150', 0, signal);
    await storage.getAttributions?.({ type: 'current' }, '100-150', 0, signal);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('fetches nothing for a version left before it settles', async () => {
    const storage = createStorage({ settleDelayMs: 50 });
    const controller = new AbortController();

    const content = storage.getContent('200-250', controller.signal);
    controller.abort();

    await expect(content).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an unreachable server as a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await createStorage().list(new AbortController().signal)).toEqual({
      ok: false,
      error: { type: 'network' },
    });
  });
});
