import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from '@y/protocols/awareness';
import * as Y from '@y/y';
import { decodeAny, encodeAny } from 'lib0/buffer';

const POLL_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;

/** HTTP transport for Yjs 14 while the socket cannot reach yhub. */
export class HttpFallback {
  private timer?: ReturnType<typeof setTimeout>;
  private abort?: AbortController;
  private pending?: Uint8Array<ArrayBuffer>;
  private active = false;
  private destroyed = false;
  private failures = 0;
  private nextRoundAt = 0;
  /** Until a GET tells what the server lacks of the edits made meanwhile. */
  private catchingUp = false;
  synced = false;

  constructor(
    private doc: Y.Doc,
    private url: string,
    private awareness: Awareness | undefined,
    private onSync: () => void,
    private onRefused: (status: number) => void,
    private readOnly = awareness === undefined,
    private pollInterval = POLL_INTERVAL_MS,
    private send: typeof fetch = fetch,
  ) {
    doc.on('update', this.onUpdate);
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (this.active && origin !== this && !this.readOnly) {
      this.pending = this.pending
        ? Y.mergeUpdates([this.pending, new Uint8Array(update)])
        : new Uint8Array(update);
      // The first edit brings the next round forward; the next ones do not
      // push it back, nor shorten the backoff after a failure.
      if (
        !this.abort &&
        !this.failures &&
        this.nextRoundAt > Date.now() + 1000
      ) {
        this.schedule(1000);
      }
    }
  };

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.nextRoundAt = Date.now() + delay;
    this.timer = setTimeout(() => void this.round(), delay);
  }

  private async request(
    method: 'GET' | 'PATCH',
    controller: AbortController,
    body?: Uint8Array,
  ) {
    const response = await this.send(this.url, {
      method,
      credentials: 'include',
      signal: controller.signal,
      ...(body && {
        headers: { 'content-type': 'application/octet-stream' },
        body: new Uint8Array(body),
      }),
    });
    controller.signal.throwIfAborted();
    if (!response.ok) {
      // 426: this bundle is too old for the documents the server holds
      if ([401, 403, 404, 426].includes(response.status)) {
        this.disconnect();
        this.onRefused(response.status);
      }
      throw new Error(
        `Collaboration HTTP ${method} failed: ${response.status}`,
      );
    }
    return response;
  }

  private async round() {
    if (!this.active || this.abort) {
      return;
    }
    const controller = new AbortController();
    this.abort = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const update = this.pending;
    this.pending = undefined;
    let patched = false;
    try {
      // Readers cannot PATCH; the websocket and backend enforce their rights.
      const fields = this.readOnly
        ? {}
        : {
            ...(update && update.byteLength > 2 && { update }),
            ...(this.awareness && {
              awareness: encodeAwarenessUpdate(this.awareness, [
                this.doc.clientID,
              ]),
            }),
          };
      // yhub refuses a PATCH that carries nothing
      if (Object.keys(fields).length) {
        await this.request('PATCH', controller, encodeAny(fields));
        patched = true;
      }
      const response = await this.request('GET', controller);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (
        this.abort !== controller ||
        controller.signal.aborted ||
        !bytes.length
      ) {
        return;
      }
      const remote = decodeAny(bytes) as {
        doc?: Uint8Array;
        awareness?: Uint8Array;
      };
      if (remote.doc instanceof Uint8Array) {
        Y.applyUpdate(this.doc, remote.doc, this);
        if (this.catchingUp && !this.readOnly) {
          // only what the server lacks, not the whole document again
          const unknown = Y.encodeStateAsUpdate(
            this.doc,
            Y.encodeStateVectorFromUpdate(remote.doc),
          );
          // the state vector leaves out none of the doc's deletions
          const { inserts, deletes } = Y.createContentIdsFromUpdate(
            unknown,
          ) as Y.ContentIds;
          const missing = Y.intersectUpdateWithContentIds(unknown, {
            inserts,
            deletes: Y.diffIdSet(deletes, Y.decodeUpdate(remote.doc).ds),
          });
          if (missing.byteLength > 2) {
            this.pending = this.pending
              ? Y.mergeUpdates([missing, this.pending])
              : missing;
          }
        }
        this.catchingUp = false;
      }
      if (this.awareness && remote.awareness instanceof Uint8Array) {
        applyAwarenessUpdate(this.awareness, remote.awareness, this);
      }
      this.failures = 0;
      this.synced = true;
      this.onSync();
    } catch (error) {
      if (this.active && this.abort === controller) {
        // an update the server accepted is not sent twice
        if (update && !patched) {
          this.pending = this.pending
            ? Y.mergeUpdates([update, this.pending])
            : update;
        }
        console.error('Collaboration HTTP fallback failed', error);
        this.failures++;
      }
    } finally {
      clearTimeout(timeout);
      if (this.abort === controller) {
        this.abort = undefined;
        if (this.active) {
          this.schedule(
            this.failures
              ? Math.min(this.pollInterval * 2 ** (this.failures - 1), 60_000)
              : this.pending
                ? 1000
                : this.pollInterval,
          );
        }
      }
    }
  }

  connect() {
    if (this.active || this.destroyed) {
      return;
    }
    // The websocket or local persistence may have changed the doc while inactive:
    // the first GET tells what of it the server lacks.
    this.pending = undefined;
    this.catchingUp = !this.readOnly;
    this.failures = 0;
    this.active = true;
    this.schedule(0);
  }

  disconnect() {
    this.active = false;
    this.synced = false;
    clearTimeout(this.timer);
    this.abort?.abort();
    this.abort = undefined;
    this.pending = undefined;
  }

  destroy() {
    this.destroyed = true;
    this.disconnect();
    this.doc.off('update', this.onUpdate);
  }
}
