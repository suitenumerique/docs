import { Awareness } from '@y/protocols/awareness';
import * as Y from '@y/y';
import { decodeAny, encodeAny } from 'lib0/buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useProviderStore } from '../useProviderStore';

const { WebsocketProvider } = vi.hoisted(() => ({
  WebsocketProvider: vi.fn(),
}));

vi.mock('@y/websocket', () => ({ WebsocketProvider }));

class FakeProvider {
  shouldConnect = true;
  wsconnected = false;
  synced = false;
  awareness!: Awareness;
  doc!: Y.Doc;
  connect = vi.fn();
  disconnect = vi.fn();
  destroy = vi.fn();

  private listeners: Record<string, Array<(...args: unknown[]) => void>> = {};

  on(event: string, listener: (...args: unknown[]) => void) {
    this.listeners[event] = [...(this.listeners[event] ?? []), listener];
    return this;
  }

  off(event: string, listener: (...args: unknown[]) => void) {
    this.listeners[event] = (this.listeners[event] ?? []).filter(
      (l) => l !== listener,
    );
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    (this.listeners[event] ?? []).forEach((listener) => listener(...args));
  }

  close(code: number | null) {
    this.emit(
      'connection-close',
      code === null ? null : { code, reason: 'close' },
    );
  }
}

let provider: FakeProvider;

beforeEach(() => {
  vi.useFakeTimers();
  // the http fallback starts on a socket close: never a real request
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(encodeAny({})))),
  );
  provider = new FakeProvider();
  WebsocketProvider.mockImplementation(function (
    _url: string,
    _room: string,
    doc: Y.Doc,
    options: { awareness: Awareness },
  ) {
    // the very document the store hands the transports
    provider.doc = doc;
    vi.spyOn(doc, 'destroy');
    provider.awareness = options.awareness;
    vi.spyOn(provider.awareness, 'destroy');
    return provider;
  });
  useProviderStore.getState().destroyProvider();
  useProviderStore
    .getState()
    .createProvider('ws://localhost/collaboration/ws/v1/docs', 'doc-id');
});

afterEach(() => {
  useProviderStore.getState().destroyProvider();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useProviderStore', () => {
  it('creates a websocket provider for the document', () => {
    expect(WebsocketProvider).toHaveBeenCalledWith(
      'ws://localhost/collaboration/ws/v1/docs',
      'doc-id',
      expect.any(Y.Doc),
      // the collaboration server refuses a bundle that does not read Yjs 14
      expect.objectContaining({ params: { yjs: '14' } }),
    );
    expect(useProviderStore.getState().provider).toBe(provider);
  });

  it('does not publish reader presence', () => {
    useProviderStore.getState().destroyProvider();
    useProviderStore
      .getState()
      .createProvider(
        'ws://localhost/collaboration/ws/v1/docs',
        'doc-id',
        undefined,
        {
          readOnly: true,
        },
      );
    const options = WebsocketProvider.mock.lastCall?.[3];
    expect(options.awareness).toBeInstanceOf(Awareness);
    expect(options.awareness.getLocalState()).toBeNull();
  });

  it('waits for content sync after the websocket connects', () => {
    provider.emit('status', { status: 'connected' });
    expect(useProviderStore.getState().isConnected).toBe(true);
    expect(useProviderStore.getState().isReady).toBe(false);
  });

  it('reports a lost connection when a previously connected socket closes', () => {
    provider.emit('status', { status: 'connected' });
    provider.close(1006);
    vi.advanceTimersByTime(3000);
    expect(useProviderStore.getState().isConnected).toBe(false);
    expect(useProviderStore.getState().hasLostConnection).toBe(true);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
  });

  it('does not report a lost connection while a socket that never opened retries', () => {
    provider.close(1006);
    provider.close(1006);
    vi.advanceTimersByTime(3000);
    expect(useProviderStore.getState().hasLostConnection).toBe(false);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
    expect(useProviderStore.getState().isReady).toBe(false);
  });

  it('does not re-render subscribers on repeated retries', () => {
    provider.close(1006);
    const listener = vi.fn();
    useProviderStore.subscribe(listener);
    provider.close(1006);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops retrying after the server refuses the connection until rechecked', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    provider.emit('status', { status: 'connected' });
    provider.close(4404);
    // spread over time: every client of the document is refused at once
    vi.advanceTimersByTime(1499);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(true);
    expect(useProviderStore.getState().hasLostConnection).toBe(false);
    expect(provider.shouldConnect).toBe(false);
    useProviderStore.getState().pauseForInactivity();
    useProviderStore.getState().resumeFromInactivity();
    expect(provider.connect).not.toHaveBeenCalled();
    useProviderStore.getState().reconnect();
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
    expect(provider.connect).toHaveBeenCalled();
  });

  it('reloads once to get a bundle the server accepts, without reconnecting in a loop', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    sessionStorage.clear();
    const send = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 426 }),
    );
    vi.stubGlobal('fetch', send);

    // the upgrade is refused too: the socket never opens, the fallback starts
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(0);

    expect(send).toHaveBeenCalledTimes(1);
    expect(provider.shouldConnect).toBe(false);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // the reload served the same bundle: refused again, it stays put
    useProviderStore.getState().destroyProvider();
    provider = new FakeProvider();
    useProviderStore
      .getState()
      .createProvider('ws://localhost/collaboration/ws/v1/docs', 'doc-id');
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(send).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not start the http fallback when the server says it is overloaded', async () => {
    const send = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', send);
    provider.emit('status', { status: 'connected' });

    provider.close(1013);
    provider.emit('status', { status: 'disconnected' });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(send).not.toHaveBeenCalled();
  });

  it('does not start the http fallback when an overloaded server refuses the first socket', async () => {
    const send = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', send);

    // the socket never opened: the fallback armed at creation is still due
    provider.close(1013);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(send).not.toHaveBeenCalled();
  });

  it('does not start the http fallback when reconnect finds the socket open', async () => {
    const send = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', send);
    provider.wsconnected = true;
    provider.emit('status', { status: 'connected' });

    // a refetch that completes late still calls reconnect
    useProviderStore.getState().reconnect();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(send).not.toHaveBeenCalled();
  });

  it('waits for the tab to be active before it reconnects', () => {
    provider.emit('status', { status: 'connected' });
    provider.close(4401);
    vi.advanceTimersByTime(3000);
    useProviderStore.getState().pauseForInactivity();
    provider.connect.mockClear();

    useProviderStore.getState().reconnect();
    expect(provider.connect).not.toHaveBeenCalled();

    useProviderStore.getState().resumeFromInactivity();
    expect(provider.connect).toHaveBeenCalled();
  });

  it('does not treat a client-initiated close as a lost connection', () => {
    provider.close(null);
    vi.advanceTimersByTime(3000);
    expect(useProviderStore.getState().hasLostConnection).toBe(false);
    expect(useProviderStore.getState().isPermanentlyClosed).toBe(false);
  });

  it('does not reconnect a client refused as outdated when the tab resumes', async () => {
    // the reload was already spent on this bundle
    sessionStorage.setItem('collaboration-outdated-reload', '14');
    const send = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 426 }),
    );
    vi.stubGlobal('fetch', send);
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);

    useProviderStore.getState().pauseForInactivity();
    useProviderStore.getState().resumeFromInactivity();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(provider.connect).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reopens the connection through reconnect', () => {
    provider.emit('status', { status: 'connected' });
    provider.close(1006);
    vi.advanceTimersByTime(3000);
    useProviderStore.getState().reconnect();
    expect(provider.connect).toHaveBeenCalled();
  });

  it('pauses and resumes the connection with the tab', () => {
    provider.emit('status', { status: 'connected' });
    provider.close(1006);
    vi.advanceTimersByTime(3000);
    useProviderStore.getState().pauseForInactivity();
    expect(useProviderStore.getState().isPausedForInactivity).toBe(true);
    expect(provider.disconnect).toHaveBeenCalled();
    useProviderStore.getState().resumeFromInactivity();
    expect(useProviderStore.getState().isPausedForInactivity).toBe(false);
    expect(provider.connect).toHaveBeenCalled();
  });

  it('reports the document as synced when the provider syncs', () => {
    provider.synced = true;
    provider.emit('sync', true);
    expect(useProviderStore.getState().isSynced).toBe(true);
    expect(useProviderStore.getState().isReady).toBe(true);
  });

  it('keeps an empty document loading after an unsuccessful sync', () => {
    provider.emit('sync', false);
    expect(useProviderStore.getState().isReady).toBe(false);
  });

  it('publishes editor updates without presence when HTTP awareness is disabled', async () => {
    const send = vi.fn<typeof fetch>(
      async () => new Response(new Uint8Array(encodeAny({}))),
    );
    vi.stubGlobal('fetch', send);
    useProviderStore.getState().destroyProvider();
    useProviderStore
      .getState()
      .createProvider(
        'ws://localhost/collaboration/ws/v1/docs',
        'doc-id',
        undefined,
        { httpAwareness: false, httpSyncInterval: 20000 },
      );
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(send.mock.calls[0]?.[0]).toContain('awareness=false');
    expect(send.mock.calls[0]?.[0]).toContain('yjs=14');
    // nothing to send yet: the first round only asks what the server holds
    expect(send.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(useProviderStore.getState().isReady).toBe(true);

    const doc = WebsocketProvider.mock.lastCall?.[2] as Y.Doc;
    doc.get('document-store').insert(0, 'edit');
    await vi.advanceTimersByTimeAsync(1000);
    const request = send.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    )?.[1] as RequestInit;
    expect(decodeAny(request.body as Uint8Array)).toHaveProperty('update');
    expect(decodeAny(request.body as Uint8Array)).not.toHaveProperty(
      'awareness',
    );
    const calls = send.mock.calls.length;
    await vi.advanceTimersByTimeAsync(19999);
    expect(send).toHaveBeenCalledTimes(calls);
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.length).toBeGreaterThan(calls);
  });

  it('uses JSON polling without publishing writes for a reader', async () => {
    const send = vi.fn<typeof fetch>(
      async () =>
        new Response('{}', {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', send);
    useProviderStore.getState().destroyProvider();
    useProviderStore
      .getState()
      .createProvider(
        'ws://localhost/collaboration/ws/v1/docs',
        'doc-id',
        undefined,
        { readOnly: true, httpJson: true },
      );
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    const request = send.mock.calls[0]?.[1] as RequestInit;
    expect(request.method).toBe('GET');
    expect(new Headers(request.headers).get('Accept')).toBe('application/json');
  });

  it.each([400, 401, 403, 404, 429, 500])(
    'only stops both transports for an HTTP access refusal (%s)',
    async (status) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async () => new Response(null, { status })),
      );
      provider.close(1006);
      await vi.advanceTimersByTimeAsync(0);
      const refused = [401, 403, 404].includes(status);
      expect(provider.shouldConnect).toBe(!refused);
      // past the jitter of the permanent close
      await vi.advanceTimersByTimeAsync(3000);
      expect(useProviderStore.getState().isPermanentlyClosed).toBe(refused);
      expect(provider.shouldConnect).toBe(!refused);
      expect(provider.disconnect).toHaveBeenCalledTimes(refused ? 1 : 0);
    },
  );

  it('stops reporting the document as synced when HTTP is refused', async () => {
    const send = vi.fn<typeof fetch>(
      async () => new Response(new Uint8Array(encodeAny({}))),
    );
    vi.stubGlobal('fetch', send);
    provider.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(useProviderStore.getState().isSynced).toBe(true);

    send.mockResolvedValue(new Response(null, { status: 403 }));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(useProviderStore.getState().isSynced).toBe(false);
    // what was loaded stays shown
    expect(useProviderStore.getState().isReady).toBe(true);
  });

  it('tears everything down with the document', () => {
    useProviderStore.getState().destroyProvider();
    expect(provider.destroy).toHaveBeenCalled();
    // eslint-disable-next-line jest/unbound-method
    expect(provider.awareness.destroy).toHaveBeenCalled();
    // eslint-disable-next-line jest/unbound-method
    expect(provider.doc.destroy).toHaveBeenCalled();
    expect(useProviderStore.getState().provider).toBeUndefined();
    expect(useProviderStore.getState().isConnected).toBe(false);
    expect(useProviderStore.getState().isReady).toBe(false);
    expect(useProviderStore.getState().isSynced).toBe(false);
  });
});
