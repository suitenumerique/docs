import * as Y from '@y/y';
import { decodeAny, encodeAny } from 'lib0/buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HttpFallback } from '../httpFallback';

const URL = 'http://collab/ydoc';

describe('HttpFallback', () => {
  let doc: Y.Doc;
  let server: Y.Doc;
  let fallback: HttpFallback;
  const send = vi.fn<typeof fetch>();
  const onSync = vi.fn();
  const onRefused = vi.fn();

  const createFallback = (readOnly = false) =>
    new HttpFallback(
      doc,
      URL,
      undefined,
      onSync,
      onRefused,
      readOnly,
      10_000,
      send,
    );

  const patches = () =>
    send.mock.calls.filter(([, init]) => init?.method === 'PATCH');

  const publishedUpdate = (index: number) => {
    const [, init] = patches()[index];
    return (decodeAny(init?.body as Uint8Array) as { update: Uint8Array })
      .update;
  };

  /** The answers the next requests of a method get, before the server's own. */
  const answers: Record<'GET' | 'PATCH', Array<() => Promise<Response>>> = {
    GET: [],
    PATCH: [],
  };

  const deferred = () => {
    let resolve!: (response: Response) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<Response>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    doc = new Y.Doc();
    server = new Y.Doc();
    answers.GET = [];
    answers.PATCH = [];
    // a server that applies what it is sent and answers with what it holds
    send.mockReset().mockImplementation(async (_input, init) => {
      const method = init?.method === 'PATCH' ? 'PATCH' : 'GET';
      const answer = answers[method].shift();
      if (answer) {
        return answer();
      }
      if (method === 'PATCH') {
        const { update } = decodeAny(init?.body as Uint8Array) as {
          update?: Uint8Array;
        };
        if (update) {
          Y.applyUpdate(server, update);
        }
        return new Response(null, { status: 204 });
      }
      return new Response(
        new Uint8Array(encodeAny({ doc: Y.encodeStateAsUpdate(server) })),
      );
    });
    fallback = createFallback();
  });

  afterEach(() => {
    fallback.destroy();
    doc.destroy();
    server.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retains no pending updates while the websocket transport is healthy', async () => {
    for (let index = 0; index < 1000; index++) {
      doc.get('content').insert(index, 'a');
    }

    await vi.advanceTimersByTimeAsync(60_000);

    expect(Reflect.get(fallback, 'pending')).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('publishes the current offline content on every activation', async () => {
    doc.get('content').insert(0, 'offline');
    fallback.connect();
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.get('content').toString()).toBe('offline');

    fallback.disconnect();
    doc.get('content').insert(7, ' again');
    expect(Reflect.get(fallback, 'pending')).toBeUndefined();

    fallback.connect();
    await vi.advanceTimersByTimeAsync(1000);

    expect(server.get('content').toString()).toBe('offline again');
    expect(fallback.synced).toBe(true);
  });

  it('sends only what the server lacks when it takes over', async () => {
    doc.get('content').insert(0, 'synced by the websocket');
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));

    // nothing is missing: no PATCH at all
    fallback.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(patches()).toHaveLength(0);
    expect(onSync).toHaveBeenCalled();

    fallback.disconnect();
    doc.get('content').insert(0, 'offline ');
    fallback.connect();
    await vi.advanceTimersByTimeAsync(1000);

    expect(patches()).toHaveLength(1);
    expect(publishedUpdate(0).byteLength).toBeLessThan(
      Y.encodeStateAsUpdate(doc).byteLength,
    );
    expect(server.get('content').toString()).toBe(
      'offline synced by the websocket',
    );
  });

  it('sends no deletion the server already holds when it takes over', async () => {
    doc.get('content').insert(0, 'synced by the websocket');
    doc.get('content').delete(0, 7);
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));

    fallback.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(patches()).toHaveLength(0);

    fallback.disconnect();
    doc.get('content').delete(0, 3);
    fallback.connect();
    await vi.advanceTimersByTimeAsync(1000);

    // the offline deletion only, not the one the server already holds
    expect(patches()).toHaveLength(1);
    const { deletes } = Y.createContentIdsFromUpdate(publishedUpdate(0));
    expect(deletes.has(doc.clientID, 0)).toBe(false);
    expect(deletes.covers(doc.clientID, 7, 3)).toBe(true);
    expect(server.get('content').toString()).toBe('the websocket');
  });

  it('retries a failed PATCH together with edits made before the retry', async () => {
    answers.PATCH.push(() =>
      Promise.resolve(new Response(null, { status: 503 })),
    );
    doc.get('content').insert(0, 'before');
    fallback.connect();
    await vi.advanceTimersByTimeAsync(1000);

    expect(patches()).toHaveLength(1);
    expect(server.get('content').toString()).toBe('');
    doc.get('content').insert(6, ' retry');
    // the edit does not cut the backoff short
    await vi.advanceTimersByTimeAsync(1000);
    expect(patches()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(9000);

    expect(patches()).toHaveLength(2);
    expect(server.get('content').toString()).toBe('before retry');
    expect(fallback.synced).toBe(true);
  });

  it('does not send again an update the server accepted when the GET fails', async () => {
    fallback.connect();
    await vi.advanceTimersByTimeAsync(0);
    doc.get('content').insert(0, 'once');
    answers.GET.push(() =>
      Promise.resolve(new Response(null, { status: 503 })),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(patches()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(patches()).toHaveLength(1);
    expect(Reflect.get(fallback, 'pending')).toBeUndefined();
  });

  it('keeps its next round while the user types', async () => {
    fallback.connect();
    await vi.advanceTimersByTimeAsync(0);

    // a round put back by each edit would never come while typing
    for (let index = 0; index < 4; index++) {
      doc.get('content').insert(index, 'a');
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(patches().length).toBeGreaterThan(0);
  });

  it.each(['PATCH', 'GET'] as const)(
    'keeps edits made during an in-flight %s in one merged pending update',
    async (method) => {
      const held = deferred();
      answers[method].push(() => held.promise);
      server.get('remote').insert(0, 'server edit');
      if (method === 'GET') {
        // made offline: only the catch-up of the held GET publishes it
        doc.get('content').insert(0, 'before');
      }
      fallback.connect();
      await vi.advanceTimersByTimeAsync(0);
      if (method === 'PATCH') {
        // the first round is a GET, the PATCH comes with the first edit
        doc.get('content').insert(0, 'before');
        await vi.advanceTimersByTimeAsync(1000);
      }

      for (let index = 0; index < 100; index++) {
        doc.get('content').insert(index, 'a');
      }
      expect(fallback).toHaveProperty('pending', expect.any(Uint8Array));
      if (method === 'PATCH') {
        Y.applyUpdate(server, publishedUpdate(0));
        held.resolve(new Response(null, { status: 204 }));
      } else {
        held.resolve(
          new Response(
            new Uint8Array(encodeAny({ doc: Y.encodeStateAsUpdate(server) })),
          ),
        );
      }
      await vi.advanceTimersByTimeAsync(1000);

      expect(server.get('content').toString()).toBe('a'.repeat(100) + 'before');
      expect(doc.get('remote').toString()).toBe('server edit');
      expect(Reflect.get(fallback, 'pending')).toBeUndefined();
    },
  );

  it.each(['resolve', 'reject'])(
    'ignores an old aborted round that later %ss after reactivation',
    async (outcome) => {
      const held = deferred();
      answers.GET.push(() => held.promise);
      doc.get('content').insert(0, 'before');
      fallback.connect();
      await vi.advanceTimersByTimeAsync(0);
      const oldSignal = send.mock.calls[0][1]?.signal;
      fallback.disconnect();
      expect(oldSignal?.aborted).toBe(true);

      doc.get('content').insert(6, ' after');
      fallback.connect();
      await vi.advanceTimersByTimeAsync(1000);
      expect(server.get('content').toString()).toBe('before after');

      if (outcome === 'resolve') {
        held.resolve(new Response(null, { status: 403 }));
      } else {
        held.reject(new Error('aborted'));
      }
      await vi.advanceTimersByTimeAsync(1000);

      expect(onRefused).not.toHaveBeenCalled();
      expect(Reflect.get(fallback, 'pending')).toBeUndefined();
      expect(fallback.synced).toBe(true);
    },
  );

  it('never PATCHes or queues updates for a read-only document', async () => {
    fallback.destroy();
    fallback = createFallback(true);
    server.get('content').insert(0, 'remote');
    doc.get('local').insert(0, 'offline');
    fallback.connect();
    await vi.advanceTimersByTimeAsync(0);
    doc.get('local').insert(7, ' edit');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(patches()).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(doc.get('content').toString()).toBe('remote');
    expect(Reflect.get(fallback, 'pending')).toBeUndefined();
    expect(fallback.synced).toBe(true);
  });
});
