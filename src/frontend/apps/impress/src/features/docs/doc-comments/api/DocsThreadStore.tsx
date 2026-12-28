import { CommentBody, ThreadStore } from '@blocknote/core/comments';
import { validate as uuidValidate } from 'uuid';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { APIError, errorCauses, fetchAPI } from '@/api';
import { mentionUser } from '@/docs/doc-editor/api';
import { Doc } from '@/features/docs/doc-management';

import { useEditorStore } from '../../doc-editor/stores';
import {
  ClientCommentData,
  ClientThreadData,
  ServerComment,
  ServerReaction,
  ServerThread,
} from '../types';

import { DocsThreadStoreAuth } from './DocsThreadStoreAuth';
import { getMentionedUserIds } from './getMentionedUserIds';
import { normalizeEmoji } from './normalizeEmoji';

type ServerThreadListResponse = ServerThread[];

/**
 * notifySubscribers generate a transaction, to distinguish
 * the origin of the update, we use a specific origin "commentMarkUpdate"
 * for the updates coming from the comment mark changes.
 */
export const COMMENT_UPDATE_ORIGIN = 'commentMarkUpdate';

export class DocsThreadStore extends ThreadStore {
  protected static COMMENTS_PING = 'commentsPing';
  protected threads: Map<string, ClientThreadData> = new Map();
  private subscribers = new Set<
    (threads: Map<string, ClientThreadData>) => void
  >();
  private awareness?: Awareness;
  private yDoc?: Y.Doc;
  private lastPingAt = 0;
  private pingTimer?: ReturnType<typeof setTimeout>;
  private onMentionError?: () => void;

  constructor(
    protected docId: Doc['id'],
    awareness: Awareness | undefined,
    protected docAuth: DocsThreadStoreAuth,
    yDoc?: Y.Doc,
  ) {
    super(docAuth);

    if (docAuth.canSee) {
      this.awareness = awareness;
      this.yDoc = yDoc;
      this.awareness?.on('update', this.onAwarenessUpdate);

      this.refreshThreads();
    }
  }

  public destroy() {
    this.awareness?.off('update', this.onAwarenessUpdate);
    if (this.pingTimer) {
      clearTimeout(this.pingTimer);
    }
  }

  private onAwarenessUpdate = async ({
    added,
    updated,
  }: {
    added: number[];
    updated: number[];
  }) => {
    if (!this.awareness) {
      return;
    }
    const states = this.awareness.getStates();
    const listClientIds = [...added, ...updated];
    for (const clientId of listClientIds) {
      // Skip our own client ID
      if (clientId === this.awareness.clientID) {
        continue;
      }

      const state:
        | {
            [DocsThreadStore.COMMENTS_PING]?: {
              at: number;
              docId: string;
              isResolving: boolean;
              threadId: string;
            };
          }
        | undefined = states.get(clientId);

      const ping = state?.commentsPing;

      // Skip if no ping information is available
      if (!ping) {
        continue;
      }

      // Skip if the document ID doesn't match
      if (ping.docId !== this.docId) {
        continue;
      }

      // The state is written by another client: skip what is malformed
      if (
        !Number.isFinite(ping.at) ||
        (ping.threadId && !uuidValidate(ping.threadId))
      ) {
        continue;
      }

      // Skip if the ping timestamp is past
      if (ping.at <= this.lastPingAt) {
        continue;
      }

      this.lastPingAt = ping.at;

      // If we know the threadId, schedule a targeted refresh. Otherwise, fall back to full refresh.
      if (ping.threadId) {
        void this.refreshThread(ping.threadId);
      } else {
        this.refreshThreads();
      }
    }
  };

  /**
   * The API path of a thread, or of one of its comments. Their ids come from
   * the comment marks of the shared document or from the awareness of other
   * clients: anything but a uuid is refused before it reaches a url.
   */
  private threadPath(threadId: string, commentId?: string) {
    if (
      !uuidValidate(threadId) ||
      (commentId !== undefined && !uuidValidate(commentId))
    ) {
      throw new APIError('Invalid thread or comment id', { status: 400 });
    }

    const path = `documents/${this.docId}/threads/${threadId}/`;
    return commentId ? `${path}comments/${commentId}/` : path;
  }

  /**
   * To ping the other clients for updates on a specific thread
   * @param threadId
   */
  private ping(threadId?: string) {
    this.awareness?.setLocalStateField(DocsThreadStore.COMMENTS_PING, {
      at: Date.now(),
      docId: this.docId,
      threadId,
    });
  }

  /**
   * Called when a user mentioned in a comment could not be notified.
   */
  public setMentionErrorHandler(handler?: () => void) {
    this.onMentionError = handler;
  }

  /**
   * Notifies the users mentioned in a saved comment, the comment being the
   * anchor of the email deeplink: it is only known once the comment is saved.
   * The users already mentioned before an edit are not notified again.
   */
  private notifyMentionedUsers({
    threadId,
    commentId,
    body,
    previousBody,
  }: {
    threadId: string;
    commentId: string;
    body: unknown;
    previousBody?: unknown;
  }) {
    const alreadyMentioned = new Set(getMentionedUserIds(previousBody));
    const userIds = getMentionedUserIds(body).filter(
      (userId) => !alreadyMentioned.has(userId),
    );

    if (userIds.length === 0) {
      return Promise.resolve();
    }

    return Promise.allSettled(
      userIds.map((mentionedUserId) =>
        mentionUser({
          docId: this.docId,
          anchorId: commentId,
          threadId,
          mentionedUserId,
        }),
      ),
    ).then((results) => {
      if (results.some(({ status }) => status === 'rejected')) {
        this.onMentionError?.();
      }
    });
  }

  /**
   * Scrolls to the bottom of a thread modal
   * @param threadId
   */
  private scrollToBottomOfThread() {
    // Use setTimeout to ensure the DOM has been updated with the new comment
    setTimeout(() => {
      const threadElement = document.querySelector('.bn-thread');
      threadElement?.scrollBy({
        top: threadElement.scrollHeight,
        behavior: 'smooth',
      });
    }, 200);
  }

  /**
   * Notifies all subscribers about the current thread state.
   * We trigger the transaction with a specific origin so we will be able
   * to flag that the update comes from a comment update.
   * The inner ydoc.transact calls from y-prosemirror will see there's already
   * an active transaction and reuse it.
   */
  private notifySubscribers() {
    // Always emit a new Map reference to help consumers detect changes
    const threads = new Map(this.threads);
    const notify = () => {
      this.subscribers.forEach((cb) => {
        try {
          cb(threads);
        } catch (e) {
          console.warn('DocsThreadStore subscriber threw', e);
        }
      });
    };

    if (this.yDoc) {
      this.yDoc.transact(notify, COMMENT_UPDATE_ORIGIN);
    } else {
      notify();
    }
  }

  private upsertClientThreadData(thread: ClientThreadData) {
    const next = new Map(this.threads);
    next.set(thread.id, thread);
    this.threads = next;
  }

  private removeThread(threadId: string) {
    const next = new Map(this.threads);
    next.delete(threadId);
    this.threads = next;
  }

  /**
   * To subscribe to thread updates
   * @param cb
   * @returns
   */
  public subscribe(cb: (threads: Map<string, ClientThreadData>) => void) {
    if (!this.docAuth.canSee) {
      return () => {};
    }

    this.subscribers.add(cb);

    // Emit initial state asynchronously to avoid running during editor init
    setTimeout(() => {
      if (this.subscribers.has(cb)) {
        cb(this.getThreads());
      }
    }, 0);

    return () => {
      this.subscribers.delete(cb);
    };
  }

  public addThreadToDocument = (options: {
    threadId: string;
    selection: {
      head: number;
      anchor: number;
    };
  }) => {
    const { threadId } = options;
    const { editor } = useEditorStore.getState();

    // Should not happen
    if (!editor || !editor._tiptapEditor?.view?.dom) {
      console.warn('Editor to add thread not ready');
      return Promise.resolve();
    }

    editor._tiptapEditor
      .chain()
      .focus?.()
      .setMark?.('comment', { orphan: false, threadId })
      .run?.();

    /**
     * We have some issues with mobiles and the formatting toolbar reopening
     * after adding a comment, so we restore the cursor position here.
     * By restoring the cursor position at the head of the selection,
     * it will automatically close the formatting toolbar.
     */
    const cursorPos = editor._tiptapEditor?.state.selection.head;
    if (cursorPos !== undefined) {
      editor._tiptapEditor?.commands.setTextSelection(cursorPos);
    }

    return Promise.resolve();
  };

  public createThread = async (options: {
    initialComment: {
      body: CommentBody;
      metadata?: unknown;
    };
    metadata?: unknown;
  }) => {
    const response = await fetchAPI(`documents/${this.docId}/threads/`, {
      method: 'POST',
      body: JSON.stringify({
        body: options.initialComment.body,
      }),
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to create thread in document',
        await errorCauses(response),
      );
    }

    const thread = (await response.json()) as ServerThread;
    const threadData: ClientThreadData = serverThreadToClientThread(thread);
    this.upsertClientThreadData(threadData);
    this.notifySubscribers();
    this.ping(threadData.id);

    const initialComment = thread.comments?.[0];
    if (initialComment) {
      void this.notifyMentionedUsers({
        threadId: thread.id,
        commentId: initialComment.id,
        body: initialComment.body,
      });
    }

    return threadData;
  };

  public getThread(threadId: string) {
    const thread = this.threads.get(threadId);
    if (!thread) {
      throw new Error('Thread not found');
    }

    return thread;
  }

  public getThreads(): Map<string, ClientThreadData> {
    if (!this.docAuth.canSee) {
      return new Map();
    }

    return this.threads;
  }

  public async refreshThread(threadId: string) {
    const response = await fetchAPI(this.threadPath(threadId), {
      method: 'GET',
    });

    // If not OK and 404, the thread might have been deleted but the
    // thread modal is still open, so we close it to avoid side effects
    if (response.status === 404) {
      // use escape key event to close the thread modal
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        }),
      );

      this.refreshThreads();
      return;
    }

    if (!response.ok) {
      throw new APIError(
        `Failed to fetch thread ${threadId}`,
        await errorCauses(response),
      );
    }

    const serverThread = (await response.json()) as ServerThread;

    // Orphan threads without comments - we delete them to avoid side effects
    if (!serverThread.comments || serverThread.comments.length === 0) {
      void this.deleteThread({ threadId });
      return;
    }

    const clientThread = serverThreadToClientThread(serverThread);
    this.upsertClientThreadData(clientThread);
    this.notifySubscribers();
  }

  public refreshThreads() {
    this.initThreads().catch((e) => {
      if (!(e instanceof APIError) || e.status !== 401) {
        throw e;
      }

      return;
    });
  }

  public async initThreads(): Promise<void> {
    const response = await fetchAPI(`documents/${this.docId}/threads/`, {
      method: 'GET',
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to get threads in document',
        await errorCauses(response),
      );
    }

    const threads = (await response.json()) as ServerThreadListResponse;
    const next = new Map<string, ClientThreadData>();
    threads.forEach((thread) => {
      // Its id ends up in the paths of the thread
      if (!uuidValidate(thread.id)) {
        return;
      }

      // Orphan threads without comments - we delete them to avoid side effects
      if (!thread.comments || thread.comments.length === 0) {
        void this.deleteThread({ threadId: thread.id });
        return;
      }

      const threadData: ClientThreadData = serverThreadToClientThread(thread);
      next.set(thread.id, threadData);
    });
    this.threads = next;
    this.notifySubscribers();
  }

  public addComment = async (options: {
    comment: {
      body: CommentBody;
      metadata?: unknown;
    };
    threadId: string;
  }) => {
    const { threadId } = options;

    const response = await fetchAPI(`${this.threadPath(threadId)}comments/`, {
      method: 'POST',
      body: JSON.stringify({
        body: options.comment.body,
      }),
    });

    if (!response.ok) {
      throw new APIError('Failed to add comment ', await errorCauses(response));
    }

    const comment = (await response.json()) as ServerComment;

    void this.notifyMentionedUsers({
      threadId,
      commentId: comment.id,
      body: comment.body,
    });

    // Optimistically update local thread with new comment
    const existing = this.threads.get(threadId);
    if (existing) {
      const updated: ClientThreadData = {
        ...existing,
        updatedAt: new Date(comment.updated_at || comment.created_at),
        comments: [...existing.comments, serverCommentToClientComment(comment)],
      };
      this.upsertClientThreadData(updated);
      this.notifySubscribers();
    } else {
      // Fallback to fetching the thread if we don't have it locally
      await this.refreshThread(threadId);
    }
    this.ping(threadId);

    // Auto-scroll to bottom of thread after adding comment
    this.scrollToBottomOfThread();

    return serverCommentToClientComment(comment);
  };

  public updateComment = async (options: {
    comment: {
      body: CommentBody;
      metadata?: unknown;
    };
    threadId: string;
    commentId: string;
  }) => {
    const { threadId, commentId, comment } = options;
    const previousBody = this.threads
      .get(threadId)
      ?.comments.find(({ id }) => id === commentId)?.body;

    const response = await fetchAPI(this.threadPath(threadId, commentId), {
      method: 'PUT',
      body: JSON.stringify({
        body: comment.body,
      }),
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to add thread to document',
        await errorCauses(response),
      );
    }

    void this.notifyMentionedUsers({
      threadId,
      commentId,
      body: comment.body,
      previousBody,
    });

    await this.refreshThread(threadId);
    this.ping(threadId);

    return;
  };

  public deleteComment = async (options: {
    threadId: string;
    commentId: string;
    softDelete?: boolean;
  }) => {
    const { threadId, commentId } = options;

    const response = await fetchAPI(this.threadPath(threadId, commentId), {
      method: 'DELETE',
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to delete comment',
        await errorCauses(response),
      );
    }

    // Optimistically remove the comment locally if we have the thread
    const existing = this.threads.get(threadId);
    if (existing) {
      const updatedComments = existing.comments.filter(
        (c) => c.id !== commentId,
      );

      // If this was the last comment, delete the thread
      if (updatedComments.length === 0) {
        await this.deleteThread({ threadId });
        return;
      }

      const updated: ClientThreadData = {
        ...existing,
        updatedAt: new Date(),
        comments: updatedComments,
      };
      this.upsertClientThreadData(updated);
      this.notifySubscribers();
    } else {
      // Fallback to fetching the thread
      await this.refreshThread(threadId);
    }
    this.ping(threadId);
  };

  public deleteThread = async (_options: { threadId: string }) => {
    const response = await fetchAPI(this.threadPath(_options.threadId), {
      method: 'DELETE',
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to delete thread',
        await errorCauses(response),
      );
    }

    // Remove locally and notify; no need to refetch everything
    this.removeThread(_options.threadId);
    this.notifySubscribers();
    this.ping(_options.threadId);
  };

  public resolveThread = async (_options: { threadId: string }) => {
    const { threadId } = _options;

    const response = await fetchAPI(`${this.threadPath(threadId)}resolve/`, {
      method: 'POST',
    });

    if (!response.ok) {
      throw new APIError(
        'Failed to resolve thread',
        await errorCauses(response),
      );
    }

    this.refreshThreads();
    this.ping(threadId);
  };

  public unresolveThread = async (_options: { threadId: string }) => {
    const response = await fetchAPI(
      `${this.threadPath(_options.threadId)}unresolve/`,
      { method: 'POST' },
    );

    if (!response.ok) {
      throw new APIError(
        'Failed to unresolve thread',
        await errorCauses(response),
      );
    }

    await this.refreshThread(_options.threadId);
    this.ping(_options.threadId);
  };

  public addReaction = async (options: {
    threadId: string;
    commentId: string;
    emoji: string;
  }) => {
    const response = await fetchAPI(
      `${this.threadPath(options.threadId, options.commentId)}reactions/`,
      {
        method: 'POST',
        body: JSON.stringify({ emoji: normalizeEmoji(options.emoji) }),
      },
    );

    if (!response.ok) {
      throw new APIError(
        'Failed to add reaction to comment',
        await errorCauses(response),
      );
    }

    await this.refreshThread(options.threadId);
    this.notifySubscribers();
    this.ping(options.threadId);
  };

  public deleteReaction = async (options: {
    threadId: string;
    commentId: string;
    emoji: string;
  }) => {
    const response = await fetchAPI(
      `${this.threadPath(options.threadId, options.commentId)}reactions/`,
      {
        method: 'DELETE',
        body: JSON.stringify({ emoji: normalizeEmoji(options.emoji) }),
      },
    );

    if (!response.ok) {
      throw new APIError(
        'Failed to delete reaction from comment',
        await errorCauses(response),
      );
    }

    await this.refreshThread(options.threadId);
    this.notifySubscribers();
    this.ping(options.threadId);
  };
}

const serverReactionToReactionData = (r: ServerReaction) => {
  return {
    emoji: r.emoji,
    createdAt: new Date(r.created_at),
    userIds: r.users?.map((user) =>
      encodeURIComponent(user.full_name || ''),
    ) || [''],
  };
};

const serverCommentToClientComment = (c: ServerComment): ClientCommentData => ({
  type: 'comment',
  id: c.id,
  userId: encodeURIComponent(c.user?.full_name || ''),
  body: c.body,
  createdAt: new Date(c.created_at),
  updatedAt: new Date(c.updated_at),
  reactions: (c.reactions ?? []).map(serverReactionToReactionData),
  metadata: { abilities: c.abilities },
});

const serverThreadToClientThread = (t: ServerThread): ClientThreadData => ({
  type: 'thread',
  id: t.id,
  createdAt: new Date(t.created_at),
  updatedAt: new Date(t.updated_at),
  comments: (t.comments ?? []).map(serverCommentToClientComment),
  resolved: t.resolved,
  resolvedUpdatedAt: t.resolved_updated_at
    ? new Date(t.resolved_updated_at)
    : undefined,
  resolvedBy: t.resolved_by || undefined,
  metadata: { abilities: t.abilities, metadata: t.metadata },
});
