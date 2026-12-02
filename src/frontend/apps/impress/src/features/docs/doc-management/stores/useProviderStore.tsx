import { Awareness } from '@y/protocols/awareness';
import { WebsocketProvider } from '@y/websocket';
import * as Y from '@y/y';
import { create } from 'zustand';

import { COLLABORATION_CLIENT_PARAMS } from '@/api';
import { collaborationHttpTarget } from '@/core/config/hooks/useCollaborationUrl';
import { Base64 } from '@/docs/doc-management';

import { withJsonTransport } from '../api/httpFallbackJson';
import { HttpFallback } from '../httpFallback';
import { rememberLocalDoc } from '../localDocs';
import { LocalPersistence } from '../localPersistence';

export interface CreateProviderOptions {
  readOnly?: boolean;
  httpJson?: boolean;
  httpSyncInterval?: number;
  httpAwareness?: boolean;
}

interface UseCollaborationStore {
  createProvider: (
    providerUrl: string,
    storeId: string,
    initialDoc?: Base64,
    options?: CreateProviderOptions,
  ) => WebsocketProvider;
  destroyProvider: () => void;
  setReady: (value: boolean) => void;
  pauseForInactivity: () => void;
  resumeFromInactivity: () => void;
  provider?: WebsocketProvider;
  persistence?: LocalPersistence;
  isConnected: boolean;
  isReady: boolean;
  isSynced: boolean;
  hasLostConnection: boolean;
  isPausedForInactivity: boolean;
  isPermanentlyClosed: boolean;
  resetLostConnection: () => void;
  reconnect: () => void;
}

const RECONNECT_JITTER_MAX_MS = 3000;
const hasContent = (doc: Y.Doc) => doc.get('document-store').length > 0;

/** The collaboration server's answer to a bundle that reads too old a Yjs. */
const OUTDATED_CLIENT_STATUS = 426;
const OUTDATED_RELOAD_KEY = 'collaboration-outdated-reload';

/**
 * Whether this tab may reload to get a bundle the collaboration server
 * accepts: once per bundle, so that a reload serving the same bundle again
 * (a frontend not deployed yet, a cached one) does not loop.
 */
const claimOutdatedReload = () => {
  try {
    if (
      sessionStorage.getItem(OUTDATED_RELOAD_KEY) ===
      COLLABORATION_CLIENT_PARAMS.yjs
    ) {
      return false;
    }
    sessionStorage.setItem(
      OUTDATED_RELOAD_KEY,
      COLLABORATION_CLIENT_PARAMS.yjs,
    );
    return true;
  } catch {
    return false;
  }
};

let lostConnectionTimeout: ReturnType<typeof setTimeout>;
let fallbackTimeout: ReturnType<typeof setTimeout>;
let fallback: HttpFallback | undefined;
/** Arms the delayed http fallback of the current provider, under its policy. */
let armFallback: (() => void) | undefined;
/** The server refused this bundle (426): resuming would only be refused again. */
let isOutdatedClient = false;

const defaultValues: Omit<
  UseCollaborationStore,
  | 'createProvider'
  | 'destroyProvider'
  | 'setReady'
  | 'pauseForInactivity'
  | 'resumeFromInactivity'
  | 'resetLostConnection'
  | 'reconnect'
> = {
  provider: undefined,
  persistence: undefined,
  isConnected: false,
  isReady: false,
  isSynced: false,
  hasLostConnection: false,
  isPausedForInactivity: false,
  isPermanentlyClosed: false,
};

export const useCollaborationStore = create<UseCollaborationStore>()(
  (set, get) => ({
    ...defaultValues,
    createProvider: (
      wsUrl,
      storeId,
      initialDoc,
      {
        readOnly = false,
        httpJson = false,
        httpSyncInterval,
        httpAwareness = true,
      } = {},
    ) => {
      const doc = new Y.Doc({ guid: storeId });
      if (initialDoc) {
        Y.applyUpdate(doc, Buffer.from(initialDoc, 'base64'));
      }

      const awareness = new Awareness(doc);
      if (readOnly) {
        // Readers can receive remote presence, but must not publish their own.
        awareness.setLocalState(null);
      }

      let persistence: LocalPersistence | undefined;
      if (typeof indexedDB !== 'undefined') {
        try {
          persistence = new LocalPersistence(storeId, doc, () => {
            if (hasContent(doc)) {
              set({ isReady: true });
            }
          });
          void rememberLocalDoc(storeId);
        } catch (error) {
          console.error('Failed to open the local copy of the document', error);
        }
      }

      const provider = new WebsocketProvider(wsUrl, storeId, doc, {
        disableBc: true,
        maxBackoffTime: 30000,
        resyncInterval: 20000,
        awareness,
        params: COLLABORATION_CLIENT_PARAMS,
      });

      const target = collaborationHttpTarget(wsUrl);
      const carriesAwareness = !readOnly && httpAwareness;
      const pollInterval = Math.max(5000, httpSyncInterval ?? 10000);
      const send: typeof fetch = (input, init) => fetch(input, init);
      const fallbackQuery = new URLSearchParams({
        branch: 'main',
        gc: 'true',
        awareness: String(carriesAwareness),
        ...COLLABORATION_CLIENT_PARAMS,
      });
      fallback = target
        ? new HttpFallback(
            doc,
            `${target.serverUrl}/ydoc/v1/${target.org}/${storeId}?${fallbackQuery.toString()}`,
            carriesAwareness ? awareness : undefined,
            () => set({ isSynced: true, isReady: true }),
            (status) => {
              provider.shouldConnect = false;
              provider.disconnect();
              clearTimeout(lostConnectionTimeout);
              clearTimeout(fallbackTimeout);
              // the socket was down already: no sync event clears this one
              set({
                isConnected: false,
                isSynced: false,
                hasLostConnection: false,
              });
              if (status === OUTDATED_CLIENT_STATUS) {
                // Not a permanent close: refetching the document and
                // reconnecting would only be refused again, in a loop. The
                // edits stay in the local copy, saved before the reload.
                isOutdatedClient = true;
                if (claimOutdatedReload()) {
                  void (async () => {
                    await get().persistence?.destroy();
                    window.location.reload();
                  })();
                }
                return;
              }
              closePermanently();
            },
            readOnly,
            carriesAwareness ? Math.min(pollInterval, 15000) : pollInterval,
            httpJson ? withJsonTransport(send) : send,
          )
        : undefined;

      /**
       * The server answers that it is overloaded (1011, 1013, 45xx): the
       * http fallback would only add to its load.
       */
      const closeAllowsFallback = (code?: number) =>
        code !== 1011 &&
        code !== 1013 &&
        !(code && code >= 4500 && code < 4600);
      let lastCloseAllowsFallback = true;

      const startFallback = () => {
        clearTimeout(fallbackTimeout);
        if (
          provider.shouldConnect &&
          lastCloseAllowsFallback &&
          !get().isPausedForInactivity
        ) {
          fallback?.connect();
        }
      };
      const waitForFallback = () => {
        clearTimeout(fallbackTimeout);
        fallbackTimeout = setTimeout(() => {
          // the socket may have opened meanwhile without a new status event
          if (!provider.wsconnected) {
            startFallback();
          }
        }, 5000);
      };
      waitForFallback();
      armFallback = waitForFallback;

      /**
       * A change of link reach refuses every client of the document at once:
       * spread the refetches of the document the permanent close triggers.
       */
      const closePermanently = () => {
        clearTimeout(lostConnectionTimeout);
        lostConnectionTimeout = setTimeout(
          () => set({ isPermanentlyClosed: true }),
          Math.random() * RECONNECT_JITTER_MAX_MS,
        );
      };

      const syncState = () => {
        const isSynced = provider.synced || (fallback?.synced ?? false);
        set({
          isSynced,
          isReady: get().isReady || isSynced || hasContent(doc),
        });
      };

      provider.on('status', ({ status }) => {
        if (status === 'connected') {
          clearTimeout(lostConnectionTimeout);
          clearTimeout(fallbackTimeout);
          fallback?.disconnect();
          set({ isConnected: true });
        } else if (
          status === 'disconnected' &&
          provider.shouldConnect &&
          lastCloseAllowsFallback
        ) {
          waitForFallback();
        }
      });

      provider.on('sync', syncState);

      provider.on('connection-close', (event: CloseEvent | null) => {
        if (get().isPausedForInactivity) {
          return;
        }
        if (event?.code === 4401 || event?.code === 4404) {
          // This callback runs before @y/websocket clears its socket. Calling
          // disconnect() here would re-enter the same close handler.
          provider.shouldConnect = false;
          clearTimeout(lostConnectionTimeout);
          clearTimeout(fallbackTimeout);
          fallback?.disconnect();
          set({
            isConnected: false,
            isReady: get().isReady || hasContent(doc),
            hasLostConnection: false,
          });
          closePermanently();
          return;
        }
        lastCloseAllowsFallback = closeAllowsFallback(event?.code);
        if (provider.shouldConnect && lastCloseAllowsFallback) {
          startFallback();
        }
        const { isConnected: wasConnected, isReady: wasReady } = get();
        const isReady = wasReady || hasContent(doc);
        if (wasConnected || isReady !== wasReady) {
          set({ isConnected: false, isReady });
        }
        if (!wasConnected) {
          return;
        }
        clearTimeout(lostConnectionTimeout);
        lostConnectionTimeout = setTimeout(
          () => set({ hasLostConnection: true }),
          Math.random() * RECONNECT_JITTER_MAX_MS,
        );
      });

      set({ provider, persistence });
      return provider;
    },
    destroyProvider: () => {
      const { provider, persistence } = get();
      clearTimeout(fallbackTimeout);
      fallback?.destroy();
      fallback = undefined;
      armFallback = undefined;
      isOutdatedClient = false;
      void persistence?.destroy();
      if (provider) {
        provider.destroy();
        provider.awareness.destroy();
        provider.doc.destroy();
      }
      clearTimeout(lostConnectionTimeout);
      set(defaultValues);
    },
    setReady: (value) => {
      set({ isReady: value });
    },
    pauseForInactivity: () => {
      if (get().isPausedForInactivity) {
        return;
      }
      clearTimeout(lostConnectionTimeout);
      clearTimeout(fallbackTimeout);
      fallback?.disconnect();
      set({
        isPausedForInactivity: true,
        hasLostConnection: false,
        // neither transport holds the document while paused
        isSynced: false,
      });
      get().provider?.disconnect();
    },
    resumeFromInactivity: () => {
      if (!get().isPausedForInactivity) {
        return;
      }
      clearTimeout(lostConnectionTimeout);
      set({ isPausedForInactivity: false });
      if (get().isPermanentlyClosed || isOutdatedClient) {
        return;
      }
      get().provider?.connect();
      armFallback?.();
    },
    resetLostConnection: () => {
      set({ hasLostConnection: false });
    },
    reconnect: () => {
      const { provider } = get();
      isOutdatedClient = false;
      set({ isPermanentlyClosed: false });
      // resuming opens the connection: not while the tab is inactive
      if (!provider || get().isPausedForInactivity) {
        return;
      }
      provider.connect();
      armFallback?.();
    },
  }),
);

export const useProviderStore = useCollaborationStore;
