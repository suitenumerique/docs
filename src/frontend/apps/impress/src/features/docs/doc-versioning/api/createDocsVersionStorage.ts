import {
  type VersionResult,
  type VersionSnapshot,
  type VersionStorage,
} from '@blocknote/core/extensions';
import { collectFragmentIds } from '@blocknote/core/y';
import { QueryClient, QueryKey } from '@tanstack/react-query';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';

import {
  APIError,
  CollaborationQuery,
  CollaborationTarget,
  fetchCollaborationAPI,
} from '@/api';

export const KEY_DOC_VERSION = 'doc-version';

const TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 50;
/**
 * How long a version must stay selected before it is fetched: browsing with
 * the arrow keys only fetches the version the user stops on.
 */
const SETTLE_DELAY_MS = 200;

/** Resolves after `delay`, or rejects as soon as the selection is superseded. */
const settle = (delay: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(resolve, delay);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });

/** One `activity` entry, as the collaboration server answers it in json. */
interface ActivityEntry {
  from: number;
  to: number;
  by?: string[] | string | null;
  customAttributions?: { k: string; v: string }[] | null;
  version?: { name?: string; custom?: unknown } | null;
}

/**
 * Authors whose changes are never grouped with others: `system` is what the
 * imported past of a legacy document is attributed to, one entry per save the
 * former backend made, which must stay one version each.
 */
const UNGROUPED_AUTHORS = ['system'];

/** The mark of the comments, a format of the text in the Yjs document. */
const COMMENT_MARK = 'comment';

/**
 * A version without its comments. @y/prosemirror stores them as formats of the
 * text (`comment--{hash}`, the mark may overlap itself): left in, a comparison
 * reports every comment added or resolved as an unattributed formatting change,
 * though the history does not show the comments. Deleting their format items
 * deletes the same ids in both documents of a comparison, so it sees none.
 * Not garbage-collected: the content a version deleted is what it shows.
 */
export const removeComments = (update: Uint8Array) => {
  const doc = new Y.Doc({ gc: false });
  try {
    Y.applyUpdateV2(doc, update);
    doc.transact((transaction) => {
      doc.store.clients.forEach((structs) =>
        structs.forEach((struct) => {
          if (
            struct instanceof Y.Item &&
            !struct.deleted &&
            struct.content instanceof Y.ContentFormat &&
            (struct.content.key === COMMENT_MARK ||
              struct.content.key.startsWith(`${COMMENT_MARK}--`))
          ) {
            struct.delete(transaction);
          }
        }),
      );
    });
    return Y.encodeStateAsUpdateV2(doc);
  } finally {
    doc.destroy();
  }
};

/** Version ids are `{from}-{to}`, the bounds of an activity entry. */
export const parseVersionId = (id: string) => {
  const range = /^(\d+)-(\d+)$/.exec(id);
  const from = Number(range?.[1]);
  const to = Number(range?.[2]);
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from > to ||
    !Number.isSafeInteger(to + 1)
  ) {
    throw new Error('Invalid version timestamp');
  }
  return { from, to };
};

/**
 * The id of the document just before a version: the baseline the oldest
 * version is compared with, nothing being listed before it.
 */
export const getVersionIdBefore = (id: string) => {
  const before = Math.max(0, parseVersionId(id).from - 1);
  return `${before}-${before}`;
};

/**
 * Version history, read from the collaboration server.
 *
 * It replaces BlockNote's `createYHubVersionStorage`, which cannot be used here:
 * its client asks for `application/x-lib0any` and offers no way to change that,
 * and some administration firewalls refuse binary answers. Every request goes
 * through `fetchCollaborationAPI` instead, so only json crosses the network, with
 * the binary fields in base64, and the session cookie goes with it.
 *
 * Only continuous history, previews, comparisons and restore are exposed: no
 * `create`, `rename` and `remove`, so no named versions.
 */
export const createDocsVersionStorage = (options: {
  target: CollaborationTarget;
  docId: string;
  /** The live document fragment: restored, and checked to receive the restore. */
  fragment: Y.Node;
  /** Changes closer than this become one version, never longer than this. */
  granularityMs: number;
  /** Keeps the versions already fetched: the past of a document never changes. */
  queryClient: QueryClient;
  settleDelayMs?: number;
}): VersionStorage<Uint8Array, Y.ContentMap> => {
  const {
    target,
    docId,
    fragment,
    granularityMs,
    queryClient,
    settleDelayMs = SETTLE_DELAY_MS,
  } = options;
  const liveDoc: unknown = fragment.doc;
  if (!(liveDoc instanceof Y.Doc)) {
    throw new Error(
      'Version history requires an attached collaboration document',
    );
  }

  /** `fetchCollaborationAPI`, with its failures turned into BlockNote's typed errors. */
  async function call<T>(
    endpoint: string,
    init: {
      query?: CollaborationQuery;
      body?: unknown;
      method?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<VersionResult<T>> {
    const { signal, ...rest } = init;
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const value = await fetchCollaborationAPI<T>(target, endpoint, docId, {
        ...rest,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return { ok: true, value };
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      if (timeout.aborted) {
        return {
          ok: false,
          error: {
            type: 'timeout',
            outcome: rest.method ? 'unknown' : 'unchanged',
          },
        };
      }
      if (error instanceof APIError) {
        const { status } = error;
        return {
          ok: false,
          error:
            status === 401 || status === 403
              ? { type: 'forbidden' }
              : status === 409 || status === 412
                ? { type: 'conflict' }
                : status === 404
                  ? { type: 'not-found' }
                  : { type: 'server', status },
        };
      }
      if (error instanceof TypeError) {
        return { ok: false, error: { type: 'network' } };
      }
      throw error;
    }
  }

  /** Read a base64 field of a json answer, failing loudly when it is missing. */
  async function binary(
    endpoint: string,
    field: string,
    init: Parameters<typeof call>[1],
  ): Promise<VersionResult<Uint8Array>> {
    const result = await call<Record<string, unknown>>(endpoint, init);
    if (!result.ok) {
      return result;
    }
    const value = result.value[field];
    if (typeof value !== 'string') {
      throw new Error(`The collaboration server returned no ${field}`);
    }
    return { ok: true, value: fromBase64(value) };
  }

  /**
   * A read of the past, from the cache or else fetched once the selection
   * settles. Not `fetchQuery`: a request shared by two selections would be
   * aborted with the first one.
   */
  async function cached<T>(
    key: QueryKey,
    signal: AbortSignal,
    load: () => Promise<VersionResult<T>>,
  ): Promise<VersionResult<T>> {
    const hit = queryClient.getQueryData<T>(key);
    if (hit !== undefined) {
      return { ok: true, value: hit };
    }
    await settle(settleDelayMs, signal);
    const result = await load();
    if (result.ok) {
      queryClient.setQueryData(key, result.value);
    }
    return result;
  }

  const getActivity = async (query: CollaborationQuery, signal: AbortSignal) =>
    call<{ activity: ActivityEntry[] }>('activity', { query, signal });

  const toSnapshot = (entry: ActivityEntry): VersionSnapshot => ({
    id: `${entry.from}-${entry.to}`,
    createdAt: entry.to,
    by: (Array.isArray(entry.by) ? entry.by : (entry.by?.split(',') ?? []))
      .map((author) => author?.trim())
      .filter(Boolean),
    name: entry.version?.name || undefined,
    metadata: entry.version?.custom,
    customAttributions: Object.fromEntries(
      entry.customAttributions?.map(({ k, v }) => [k, v]) ?? [],
    ),
  });

  return {
    // The newest entry is the current state: no separate local capture.
    showCurrentVersion: false,

    async list(signal, cursor) {
      const query: CollaborationQuery = cursor
        ? Object.fromEntries(new URLSearchParams(cursor))
        : {
            order: 'desc',
            limit: DEFAULT_LIMIT,
            customAttributions: true,
            versions: true,
            // A version is a moment of the document, whoever edited it.
            group: true,
            groupByUser: false,
            groupMaxGap: granularityMs,
            groupMaxDuration: granularityMs,
            groupExclude: UNGROUPED_AUTHORS.join(','),
          };
      const limit = Number(query.limit);

      // One extra entry tells whether there is a next page.
      const page = await getActivity({ ...query, limit: limit + 1 }, signal);
      if (!page.ok) {
        return page;
      }

      const entries = page.value.activity.slice(0, limit);
      const last = entries.at(-1);
      let nextCursor: string | undefined;
      if (page.value.activity.length > limit && last && last.from > 0) {
        const next = new URLSearchParams();
        Object.entries(query).forEach(([key, value]) => {
          if (value !== undefined) {
            next.set(key, String(value));
          }
        });
        next.set('to', String(last.from - 1));
        nextCursor = next.toString();
      }

      return {
        ok: true,
        value: { snapshots: entries.map(toSnapshot), nextCursor },
      };
    },

    async getContent(id, signal) {
      const { to } = parseVersionId(id);
      return cached(
        [KEY_DOC_VERSION, docId, 'content', to],
        signal,
        async () => {
          const content = await binary('changeset', 'ydoc', {
            query: { ydoc: true, to },
            signal,
          });
          return content.ok
            ? {
                ok: true,
                value: removeComments(
                  Y.convertUpdateFormatV1ToV2(content.value),
                ),
              }
            : content;
        },
      );
    },

    async getAttributions(selection, baselineId, _capturedAt, signal) {
      const from = parseVersionId(baselineId).to + 1;
      // Up to Current, the changes go on as the document is edited
      const to =
        selection.type === 'current'
          ? undefined
          : parseVersionId(selection.id).to;
      const load = async (): Promise<VersionResult<Y.ContentMap>> => {
        const attributions = await binary('changeset', 'attributions', {
          query: { from, to, attributions: true },
          signal,
        });
        return attributions.ok
          ? { ok: true, value: Y.decodeContentMap(attributions.value) }
          : attributions;
      };
      return to === undefined
        ? load()
        : cached(
            [KEY_DOC_VERSION, docId, 'attributions', from, to],
            signal,
            load,
          );
    },

    async restore(id) {
      // No finite `to`: the IDs must cover the latest available editor state.
      const from = parseVersionId(id).to + 1;
      // changeset retains deleted descendants inside this window, but collects
      // older deleted content. Unlike gc=false, it respects the access-date ray.
      const retained = await binary('changeset', 'ydoc', {
        query: { from, ydoc: true },
      });
      if (!retained.ok) {
        return retained;
      }
      const ids = collectFragmentIds(fragment, retained.value);
      // Native rollback is additive, not a lock: new IDs written after this
      // snapshot may survive. Other roots are excluded from both ID sets.
      const restored = await call('rollback', {
        method: 'POST',
        body: {
          from,
          contentIds: toBase64(
            Y.encodeContentIds({ inserts: ids, deletes: ids }),
          ),
        },
      });
      if (!restored.ok) {
        return restored;
      }
      // Success means the live doc received the restore, even if the websocket
      // is delayed. Fetch only current GC content, not restricted full history.
      const document = await binary('ydoc', 'doc', {});
      if (!document.ok) {
        return document.error.type === 'timeout'
          ? { ok: false, error: { type: 'timeout', outcome: 'unknown' } }
          : document;
      }
      Y.applyUpdate(liveDoc, document.value);
      return { ok: true, value: undefined };
    },
  };
};
