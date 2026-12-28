import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from '@y/protocols/awareness';
import { WebsocketProvider } from '@y/websocket';
import * as Y from '@y/y';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBroadcastStore } from '../useBroadcastStore';

const TASK = 'doc-doc-id';

/** A peer on the same document, whose awareness reaches ours. */
const createPeer = (local: Awareness) => {
  const awareness = new Awareness(new Y.Doc());
  awareness.setLocalState({ user: { name: 'peer' } });
  awareness.on(
    'update',
    ({ added, updated, removed }: Record<string, number[]>) => {
      applyAwarenessUpdate(
        local,
        encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]),
        'remote',
      );
    },
  );
  return awareness;
};

const join = (local: Awareness, peer: Awareness) =>
  applyAwarenessUpdate(
    local,
    encodeAwarenessUpdate(peer, [peer.clientID]),
    'remote',
  );

const setup = (localState: Record<string, unknown> | null = {}) => {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalState(localState);
  useBroadcastStore
    .getState()
    .setBroadcastProvider({ doc, awareness } as unknown as WebsocketProvider);
  const action = vi.fn();
  useBroadcastStore.getState().addTask(TASK, action);
  return { doc, awareness, action };
};

/** What a peer's broadcast looks like once it reaches us. */
const broadcastFrom = (peer: Awareness) => {
  const broadcasts = (peer.getLocalState()?.broadcast ?? {}) as Record<
    string,
    number
  >;
  peer.setLocalStateField('broadcast', {
    ...broadcasts,
    [TASK]: (broadcasts[TASK] ?? 0) + 1,
  });
};

afterEach(() => {
  useBroadcastStore.getState().cleanupBroadcast();
});

describe('useBroadcastStore', () => {
  it('runs the task at each broadcast of a peer, and only then', () => {
    const { awareness, action } = setup();
    const peer = createPeer(awareness);
    join(awareness, peer);

    broadcastFrom(peer);
    expect(action).toHaveBeenCalledTimes(1);

    // the peer moving its cursor is no broadcast
    peer.setLocalStateField('cursor', { anchor: 1 });
    expect(action).toHaveBeenCalledTimes(1);

    broadcastFrom(peer);
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('does not run the task for the past broadcasts of a peer joining', () => {
    const { awareness, action } = setup();
    const peer = new Awareness(new Y.Doc());
    peer.setLocalState({ broadcast: { [TASK]: 3 } });

    join(awareness, peer);

    expect(action).not.toHaveBeenCalled();
  });

  it('publishes the broadcast in the awareness, without writing the document', () => {
    const { doc, awareness, action } = setup();
    const updates = vi.fn();
    doc.on('update', updates);

    useBroadcastStore.getState().broadcast(TASK);
    useBroadcastStore.getState().broadcast(TASK);

    expect(awareness.getLocalState()).toMatchObject({
      broadcast: { [TASK]: 2 },
    });
    expect(updates).not.toHaveBeenCalled();
    // its own broadcast is not news to the sender
    expect(action).not.toHaveBeenCalled();
  });

  it('publishes nothing for a reader, who has no awareness of their own', () => {
    const { awareness } = setup(null);

    useBroadcastStore.getState().broadcast(TASK);

    expect(awareness.getLocalState()).toBeNull();
  });
});
