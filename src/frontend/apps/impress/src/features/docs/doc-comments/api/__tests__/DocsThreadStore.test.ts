import { waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DocsThreadStore } from '../DocsThreadStore';
import { DocsThreadStoreAuth } from '../DocsThreadStoreAuth';

const BASE_URL = 'http://test.jest/api/v1.0';
const docId = 'test-doc-id';
const THREAD_ID = '00000001-0000-4000-8000-000000000001';
const OTHER_THREAD_ID = '00000002-0000-4000-8000-000000000002';
const VALID_THREAD_ID = '00000003-0000-4000-8000-000000000003';
const ORPHAN_THREAD_ID = '00000004-0000-4000-8000-000000000004';
const OTHER_ORPHAN_THREAD_ID = '00000005-0000-4000-8000-000000000005';
const DELETED_THREAD_ID = '00000006-0000-4000-8000-000000000006';
const COMMENT_ID = '00000007-0000-4000-8000-000000000007';
const OTHER_COMMENT_ID = '00000008-0000-4000-8000-000000000008';
const NEW_COMMENT_ID = '00000009-0000-4000-8000-000000000009';
const THREADS_URL = `${BASE_URL}/documents/${docId}/threads/`;
const threadUrl = (id: string) =>
  `${BASE_URL}/documents/${docId}/threads/${id}/`;

const makeThread = (id: string, comments: unknown[] | null = []) => ({
  id,
  created_at: '2025-12-04T08:10:47.976364Z',
  updated_at: '2025-12-04T08:10:47.976377Z',
  comments,
  resolved: false,
  metadata: {},
  abilities: {},
});

const makeComment = (
  id: string,
  body: unknown = { type: 'doc', content: [] },
) => ({
  id,
  user: { full_name: 'Test User' },
  body,
  created_at: '2025-12-04T08:10:47.976364Z',
  updated_at: '2025-12-04T08:10:47.976364Z',
  reactions: [],
  metadata: {},
  abilities: {},
});

describe('DocsThreadStore - Orphan Thread Handling', () => {
  let threadStore: DocsThreadStore;
  let mockAuth: DocsThreadStoreAuth;
  let dispatchEventSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    dispatchEventSpy = vi
      .spyOn(document, 'dispatchEvent')
      .mockReturnValue(true);

    // Default: empty thread list
    fetchMock.get(THREADS_URL, [], { name: 'threads-list' });

    mockAuth = {
      canSee: true,
      canComment: true,
    } as unknown as DocsThreadStoreAuth;

    threadStore = new DocsThreadStore(docId, undefined, mockAuth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fetchMock.hardReset();
  });

  describe('initThreads()', () => {
    it('should store valid threads and ignore orphan threads', async () => {
      const validThread = makeThread(VALID_THREAD_ID, [
        makeComment(COMMENT_ID),
      ]);
      const orphanEmpty = makeThread(ORPHAN_THREAD_ID, []);
      const orphanNull = makeThread(OTHER_ORPHAN_THREAD_ID, null);

      fetchMock.removeRoute('threads-list');
      fetchMock.get(THREADS_URL, [validThread, orphanEmpty, orphanNull], {
        name: 'threads-list',
      });
      // initThreads calls deleteThread for orphans
      fetchMock.delete(threadUrl(ORPHAN_THREAD_ID), 204);
      fetchMock.delete(threadUrl(OTHER_ORPHAN_THREAD_ID), 204);

      await threadStore.initThreads();

      const stored = threadStore.getThreads();
      expect(stored.size).toBe(1);
      expect(stored.has(VALID_THREAD_ID)).toBe(true);
      expect(stored.has(ORPHAN_THREAD_ID)).toBe(false);
      expect(stored.has(OTHER_ORPHAN_THREAD_ID)).toBe(false);
    });

    it('should delete orphan threads via the API', async () => {
      fetchMock.removeRoute('threads-list');
      fetchMock.get(THREADS_URL, [makeThread(ORPHAN_THREAD_ID, [])], {
        name: 'threads-list',
      });
      fetchMock.delete(threadUrl(ORPHAN_THREAD_ID), 204);

      await threadStore.initThreads();

      expect(
        fetchMock.callHistory.called(threadUrl(ORPHAN_THREAD_ID), {
          method: 'DELETE',
        }),
      ).toBe(true);
    });

    it('should handle an empty thread list', async () => {
      fetchMock.removeRoute('threads-list');
      fetchMock.get(THREADS_URL, [], { name: 'threads-list' });

      await threadStore.initThreads();

      expect(threadStore.getThreads().size).toBe(0);
    });

    it('should throw when the API returns an error', async () => {
      fetchMock.removeRoute('threads-list');
      fetchMock.get(
        THREADS_URL,
        { status: 500, body: {} },
        { name: 'threads-list' },
      );

      await expect(threadStore.initThreads()).rejects.toThrow(
        'Failed to get threads in document',
      );
    });
  });

  describe('refreshThread()', () => {
    it('should delete an orphan thread (no comments) via the API', async () => {
      const threadId = ORPHAN_THREAD_ID;
      fetchMock.get(threadUrl(threadId), makeThread(threadId, []));
      fetchMock.delete(threadUrl(threadId), 204);

      await threadStore.refreshThread(threadId);

      expect(
        fetchMock.callHistory.called(threadUrl(threadId), { method: 'DELETE' }),
      ).toBe(true);
    });

    it('should store a valid thread (with comments) without deleting it', async () => {
      const threadId = VALID_THREAD_ID;
      const serverThread = makeThread(threadId, [makeComment(COMMENT_ID)]);
      fetchMock.get(threadUrl(threadId), serverThread);

      await threadStore.refreshThread(threadId);

      expect(
        fetchMock.callHistory.called(threadUrl(threadId), { method: 'DELETE' }),
      ).toBe(false);
      expect(threadStore.getThreads().has(threadId)).toBe(true);
    });

    it('should dispatch Escape and call refreshThreads on 404', async () => {
      const threadId = DELETED_THREAD_ID;
      fetchMock.get(threadUrl(threadId), 404);
      fetchMock.removeRoute('threads-list');
      fetchMock.get(THREADS_URL, [], { name: 'threads-list' });

      await threadStore.refreshThread(threadId);

      expect(dispatchEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'Escape' }),
      );
    });
  });

  describe('deleteComment()', () => {
    it('should delete the thread when the last comment is removed', async () => {
      const threadId = THREAD_ID;
      const commentId = COMMENT_ID;

      // Seed the store with a thread that has one comment
      fetchMock.removeRoute('threads-list');
      fetchMock.get(
        THREADS_URL,
        [makeThread(threadId, [makeComment(commentId)])],
        {
          name: 'threads-list',
        },
      );
      await threadStore.initThreads();

      fetchMock.delete(
        `${BASE_URL}/documents/${docId}/threads/${threadId}/comments/${commentId}/`,
        204,
      );
      fetchMock.delete(threadUrl(threadId), 204);

      await threadStore.deleteComment({ threadId, commentId });

      expect(
        fetchMock.callHistory.called(threadUrl(threadId), { method: 'DELETE' }),
      ).toBe(true);
      expect(threadStore.getThreads().has(threadId)).toBe(false);
    });

    it('should keep the thread when other comments remain after deletion', async () => {
      const threadId = THREAD_ID;
      const commentToDelete = COMMENT_ID;

      fetchMock.removeRoute('threads-list');
      fetchMock.get(
        THREADS_URL,
        [
          makeThread(threadId, [
            makeComment(commentToDelete),
            makeComment(OTHER_COMMENT_ID),
          ]),
        ],
        { name: 'threads-list' },
      );
      await threadStore.initThreads();

      fetchMock.delete(
        `${BASE_URL}/documents/${docId}/threads/${threadId}/comments/${commentToDelete}/`,
        204,
      );

      await threadStore.deleteComment({ threadId, commentId: commentToDelete });

      expect(
        fetchMock.callHistory.called(threadUrl(threadId), { method: 'DELETE' }),
      ).toBe(false);
      expect(threadStore.getThreads().has(threadId)).toBe(true);
      expect(threadStore.getThreads().get(threadId)?.comments).toHaveLength(1);
    });
  });
});

describe('DocsThreadStore - Mentions in comments', () => {
  const MENTION_URL = `${BASE_URL}/documents/${docId}/mention/`;
  const threadId = THREAD_ID;
  const commentUrl = (commentId = '') =>
    `${BASE_URL}/documents/${docId}/threads/${threadId}/comments/${commentId ? `${commentId}/` : ''}`;
  const bodyMentioning = (...userIds: string[]) => [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hello ', styles: {} },
        ...userIds.map((userId) => ({
          type: 'userMentionInline',
          props: { userId, fullName: `User ${userId}` },
        })),
      ],
      children: [],
    },
  ];
  const mentionsPosted = () =>
    fetchMock.callHistory
      .calls(MENTION_URL)
      .map(({ options }) => JSON.parse(options.body as string));

  let threadStore: DocsThreadStore;

  beforeEach(async () => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    vi.spyOn(document, 'dispatchEvent').mockReturnValue(true);
    fetchMock.get(THREADS_URL, [
      makeThread(threadId, [makeComment(COMMENT_ID, bodyMentioning('u1'))]),
    ]);
    fetchMock.get(
      threadUrl(threadId),
      makeThread(threadId, [makeComment(COMMENT_ID)]),
    );
    fetchMock.post(MENTION_URL, { status: 201, body: {} });

    threadStore = new DocsThreadStore(docId, undefined, {
      canSee: true,
      canComment: true,
    } as unknown as DocsThreadStoreAuth);
    await threadStore.initThreads();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fetchMock.hardReset();
  });

  it('notifies the users mentioned in a new thread, anchored on its comment', async () => {
    const body = bodyMentioning('u1', 'u2');
    fetchMock.post(
      THREADS_URL,
      makeThread(OTHER_THREAD_ID, [makeComment(OTHER_COMMENT_ID, body)]),
    );

    await threadStore.createThread({ initialComment: { body } });

    await waitFor(() => expect(mentionsPosted()).toHaveLength(2));
    expect(mentionsPosted()).toEqual([
      {
        anchor_id: OTHER_COMMENT_ID,
        thread_id: OTHER_THREAD_ID,
        mentioned_user_id: 'u1',
      },
      {
        anchor_id: OTHER_COMMENT_ID,
        thread_id: OTHER_THREAD_ID,
        mentioned_user_id: 'u2',
      },
    ]);
  });

  it('notifies the users mentioned in a reply', async () => {
    const body = bodyMentioning('u3');
    fetchMock.post(commentUrl(), makeComment(NEW_COMMENT_ID, body));

    await threadStore.addComment({ threadId, comment: { body } });

    await waitFor(() =>
      expect(mentionsPosted()).toEqual([
        {
          anchor_id: NEW_COMMENT_ID,
          thread_id: threadId,
          mentioned_user_id: 'u3',
        },
      ]),
    );
  });

  it('notifies only the users newly mentioned by an edit', async () => {
    fetchMock.put(commentUrl(COMMENT_ID), 200);

    await threadStore.updateComment({
      threadId,
      commentId: COMMENT_ID,
      comment: { body: bodyMentioning('u1', 'u4') },
    });

    await waitFor(() =>
      expect(mentionsPosted()).toEqual([
        {
          anchor_id: COMMENT_ID,
          thread_id: threadId,
          mentioned_user_id: 'u4',
        },
      ]),
    );
  });

  it('does not call the backend for a comment without mention', async () => {
    const body = bodyMentioning();
    fetchMock.post(commentUrl(), makeComment(NEW_COMMENT_ID, body));

    await threadStore.addComment({ threadId, comment: { body } });

    expect(fetchMock.callHistory.calls(MENTION_URL)).toHaveLength(0);
  });

  it('reports once when mentioned users could not be notified', async () => {
    const onMentionError = vi.fn();
    threadStore.setMentionErrorHandler(onMentionError);
    fetchMock.removeRoutes();
    fetchMock.post(MENTION_URL, { status: 400, body: {} });
    const body = bodyMentioning('u5', 'u6');
    fetchMock.post(commentUrl(), makeComment(NEW_COMMENT_ID, body));

    await threadStore.addComment({ threadId, comment: { body } });

    await waitFor(() => expect(onMentionError).toHaveBeenCalledTimes(1));
    expect(fetchMock.callHistory.calls(MENTION_URL)).toHaveLength(2);
  });
});

describe('DocsThreadStore - Ids from collaborative data', () => {
  const TRAVERSAL_ID = '../../../../../media/test-doc-id/attachments/file.json';
  const body = { type: 'doc', content: [] } as never;

  let threadStore: DocsThreadStore;

  beforeEach(async () => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    vi.spyOn(document, 'dispatchEvent').mockReturnValue(true);
    fetchMock.get(THREADS_URL, [], { name: 'threads-list' });

    threadStore = new DocsThreadStore(docId, undefined, {
      canSee: true,
      canComment: true,
    } as unknown as DocsThreadStoreAuth);
    await threadStore.initThreads();
    fetchMock.clearHistory();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fetchMock.hardReset();
  });

  it.each([
    ['refreshThread', () => threadStore.refreshThread(TRAVERSAL_ID)],
    [
      'deleteThread',
      () => threadStore.deleteThread({ threadId: TRAVERSAL_ID }),
    ],
    [
      'resolveThread',
      () => threadStore.resolveThread({ threadId: TRAVERSAL_ID }),
    ],
    [
      'unresolveThread',
      () => threadStore.unresolveThread({ threadId: TRAVERSAL_ID }),
    ],
    [
      'addComment',
      () =>
        threadStore.addComment({ threadId: TRAVERSAL_ID, comment: { body } }),
    ],
    [
      'updateComment',
      () =>
        threadStore.updateComment({
          threadId: THREAD_ID,
          commentId: TRAVERSAL_ID,
          comment: { body },
        }),
    ],
    [
      'deleteComment',
      () =>
        threadStore.deleteComment({
          threadId: TRAVERSAL_ID,
          commentId: COMMENT_ID,
        }),
    ],
    [
      'addReaction',
      () =>
        threadStore.addReaction({
          threadId: THREAD_ID,
          commentId: '..',
          emoji: '👍',
        }),
    ],
    [
      'deleteReaction',
      () =>
        threadStore.deleteReaction({
          threadId: '..',
          commentId: COMMENT_ID,
          emoji: '👍',
        }),
    ],
  ])('%s refuses an id that is not a uuid', async (_, call) => {
    await expect(call()).rejects.toThrow('Invalid thread or comment id');
    expect(fetchMock.callHistory.calls()).toHaveLength(0);
  });

  it('ignores the threads of the list whose id is not a uuid', async () => {
    fetchMock.removeRoute('threads-list');
    fetchMock.get(THREADS_URL, [
      makeThread(TRAVERSAL_ID, []),
      makeThread(THREAD_ID, [makeComment(COMMENT_ID)]),
    ]);

    await threadStore.initThreads();

    expect([...threadStore.getThreads().keys()]).toEqual([THREAD_ID]);
    expect(
      fetchMock.callHistory.calls().filter(({ options }) => {
        return options.method?.toUpperCase() === 'DELETE';
      }),
    ).toHaveLength(0);
  });

  describe('awareness pings', () => {
    let onUpdate: (change: { added: number[]; updated: number[] }) => void;
    let states: Map<number, unknown>;

    beforeEach(() => {
      states = new Map();
      const awareness = {
        clientID: 1,
        on: (_: string, cb: typeof onUpdate) => {
          onUpdate = cb;
        },
        off: vi.fn(),
        getStates: () => states,
        setLocalStateField: vi.fn(),
      };

      threadStore = new DocsThreadStore(
        docId,
        awareness as never,
        { canSee: true, canComment: true } as unknown as DocsThreadStoreAuth,
      );
    });

    const ping = async (commentsPing: Record<string, unknown>) => {
      fetchMock.clearHistory();
      states.set(2, { commentsPing: { docId, ...commentsPing } });
      onUpdate({ added: [], updated: [2] });
      // let the refresh, if any, reach fetch
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    it('refreshes the thread of a ping', async () => {
      fetchMock.get(
        threadUrl(THREAD_ID),
        makeThread(THREAD_ID, [makeComment(COMMENT_ID)]),
      );

      await ping({ at: 1, threadId: THREAD_ID });

      expect(fetchMock.callHistory.called(threadUrl(THREAD_ID))).toBe(true);
    });

    it.each([
      ['a thread id that is not a uuid', { at: 1, threadId: TRAVERSAL_ID }],
      ['a timestamp that is not a number', { at: '1', threadId: THREAD_ID }],
      ['an endless timestamp', { at: Infinity }],
    ])('ignores a ping with %s', async (_, commentsPing) => {
      await ping(commentsPing);

      expect(fetchMock.callHistory.calls()).toHaveLength(0);
    });
  });
});
