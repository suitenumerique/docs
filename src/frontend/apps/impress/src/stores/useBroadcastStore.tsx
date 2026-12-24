import { WebsocketProvider } from '@y/websocket';
import { create } from 'zustand';

/**
 * The awareness field the broadcasts travel in: per task label, a counter
 * bumped at each broadcast.
 */
const BROADCAST_FIELD = 'broadcast';

type Broadcasts = Record<string, number>;

interface AwarenessChange {
  added: number[];
  updated: number[];
  removed: number[];
}

interface BroadcastState {
  addTask: (taskLabel: string, action: () => void) => void;
  broadcast: (taskLabel: string) => void;
  cleanupBroadcast: () => void;
  provider?: WebsocketProvider;
  setBroadcastProvider: (provider: WebsocketProvider) => void;
  tasks: Record<string, () => void>;
}

/**
 * Tells the other users of a document that something about it changed (its
 * title, its accesses), so that they refetch it.
 *
 * The signal goes through the awareness, not the document: a write to the
 * document would be an edit, which the version history would show as a
 * version of its author that changes nothing. A reader publishes no awareness,
 * but only an editor renames or shares a document.
 */
export const useBroadcastStore = create<BroadcastState>((set, get) => {
  /** The counters last seen of each peer, so that only a bump runs a task. */
  let seen = new Map<number, Broadcasts>();

  const broadcastsOf = (provider: WebsocketProvider, clientId: number) =>
    ((provider.awareness.getStates().get(clientId) ?? {})[BROADCAST_FIELD] ??
      {}) as Broadcasts;

  const onAwarenessChange = (
    { added, updated, removed }: AwarenessChange,
    origin: unknown,
  ) => {
    const provider = get().provider;
    if (!provider || origin === 'local') {
      return;
    }
    const localId = provider.awareness.clientID;

    // a peer joining brings its past broadcasts: they are not news
    added
      .filter((clientId) => clientId !== localId)
      .forEach((clientId) =>
        seen.set(clientId, broadcastsOf(provider, clientId)),
      );
    removed.forEach((clientId) => seen.delete(clientId));

    updated
      .filter((clientId) => clientId !== localId)
      .forEach((clientId) => {
        const previous = seen.get(clientId) ?? {};
        const current = broadcastsOf(provider, clientId);
        seen.set(clientId, current);
        Object.entries(current)
          .filter(([taskLabel, count]) => previous[taskLabel] !== count)
          .forEach(([taskLabel]) => get().tasks[taskLabel]?.());
      });
  };

  return {
    provider: undefined,
    tasks: {},
    setBroadcastProvider: (provider) => {
      get().provider?.awareness.off('change', onAwarenessChange);
      seen = new Map();
      provider.awareness.on('change', onAwarenessChange);
      set({ provider });
    },
    addTask: (taskLabel, action) => {
      set((state) => ({ tasks: { ...state.tasks, [taskLabel]: action } }));
    },
    broadcast: (taskLabel) => {
      const awareness = get().provider?.awareness;
      if (!awareness) {
        return;
      }
      const broadcasts = (awareness.getLocalState()?.[BROADCAST_FIELD] ??
        {}) as Broadcasts;
      awareness.setLocalStateField(BROADCAST_FIELD, {
        ...broadcasts,
        [taskLabel]: (broadcasts[taskLabel] ?? 0) + 1,
      });
    },
    cleanupBroadcast: () => {
      get().provider?.awareness.off('change', onAwarenessChange);
      seen = new Map();
      set({ tasks: {}, provider: undefined });
    },
  };
});
