import * as Y from '@y/y';
import { IDBPDatabase, openDB } from 'idb';

/**
 * Yjs 14-compatible storage using the same `updates` database as y-indexeddb.
 * The old provider cannot be used here because it imports its own Yjs 13 copy.
 */
export class LocalPersistence {
  private db?: IDBPDatabase;
  private pending: Uint8Array[] = [];
  /** Updates a write failed to save, retried with the next one. */
  private unsaved: Uint8Array<ArrayBuffer>[] = [];
  private destroyed = false;
  private updateCount = 0;
  private write = Promise.resolve();
  private loading: Promise<void>;

  constructor(
    readonly name: string,
    private doc: Y.Doc,
    private onSynced: () => void,
  ) {
    doc.on('update', this.onUpdate);
    this.loading = this.load();
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this || this.destroyed) {
      return;
    }
    if (!this.db) {
      this.pending.push(update);
      return;
    }
    this.store(update);
  };

  private store(update: Uint8Array) {
    const db = this.db;
    if (!db) {
      return;
    }
    this.unsaved.push(new Uint8Array(update));
    this.write = this.write
      .then(async () => {
        // an earlier write that failed may already have carried this one
        const updates = this.unsaved.splice(0);
        if (!updates.length) {
          return;
        }
        try {
          await db.add(
            'updates',
            updates.length === 1 ? updates[0] : Y.mergeUpdates(updates),
          );
        } catch (error) {
          // Kept for the next write: a full storage may be only for a while.
          this.unsaved.unshift(...updates);
          throw error;
        }
        if (++this.updateCount >= 500) {
          await this.compact(db);
        }
      })
      .catch((error) => {
        console.error('Failed to save the local copy of the document', error);
      });
  }

  /**
   * Replace the update log with one snapshot. Another tab of the same document
   * writes in this log updates this one never applied: the snapshot merges
   * every record it deletes, read in the same transaction, so that no tab can
   * add one in between. An interrupted compaction deletes nothing.
   */
  private async compact(db: IDBPDatabase) {
    const tx = db.transaction('updates', 'readwrite');
    // a failed request rejects tx.done too: awaited below only on success
    tx.done.catch(() => {});
    const records: Uint8Array<ArrayBuffer>[] = await tx.store.getAll();
    const snapshotKey = await tx.store.add(
      Y.mergeUpdates([...records, Y.encodeStateAsUpdate(this.doc)]),
    );
    await tx.store.delete(IDBKeyRange.upperBound(snapshotKey, true));
    await tx.done;
    this.updateCount = 1;
  }

  private async load() {
    try {
      const db = await openDB(this.name, 1, {
        upgrade: (database) => {
          if (!database.objectStoreNames.contains('updates')) {
            database.createObjectStore('updates', { autoIncrement: true });
          }
          if (!database.objectStoreNames.contains('custom')) {
            database.createObjectStore('custom');
          }
        },
      });
      this.db = db;
      const updates: Uint8Array[] = await db.getAll('updates');
      this.updateCount = updates.length;
      Y.transact(
        this.doc,
        () => updates.forEach((update) => Y.applyUpdate(this.doc, update)),
        this,
      );
      if (!this.destroyed) {
        this.onSynced();
      }
    } catch (error) {
      console.error('Failed to open the local copy of the document', error);
    } finally {
      // once the database is open, even a failed read must not drop them
      this.pending.splice(0).forEach((update) => this.store(update));
    }
  }

  async destroy() {
    this.destroyed = true;
    this.doc.off('update', this.onUpdate);
    await this.loading;
    await this.write;
    if (this.unsaved.length) {
      // no later edit retries what a failed write kept: last try
      this.store(Y.mergeUpdates(this.unsaved.splice(0)));
      await this.write;
    }
    this.db?.close();
  }
}
