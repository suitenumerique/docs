import { WorkboxPlugin } from 'workbox-core';

import { Doc, DocsResponse } from '@/docs/doc-management';
import { LinkReach, LinkRole, Role } from '@/docs/doc-management/types';

import { DBRequest, DocsDB } from '../DocsDB';
import { RequestSerializer } from '../RequestSerializer';
import { SyncManager } from '../SyncManager';

interface OptionsReadonly {
  tableName: 'doc-list' | 'doc-item' | 'doc-tree';
  type: 'list' | 'item' | 'tree';
}

interface OptionsMutate {
  type: 'update' | 'delete' | 'create';
}

interface OptionsSync {
  type: 'synch';
}

type Options = (OptionsReadonly | OptionsMutate | OptionsSync) & {
  syncManager: SyncManager;
};

/**
 * A cached `documents/{id}/tree/` response with `patch` merged into every node
 * whose id matches — the root included. Returns a new tree; the input is left
 * alone.
 */
export const patchTreeNode = (
  node: Doc,
  docId: string,
  patch: Partial<Doc>,
): Doc => {
  const next = node.id === docId ? { ...node, ...patch } : node;

  if (!node.children?.length) {
    return next;
  }

  return {
    ...next,
    children: node.children.map((child) => patchTreeNode(child, docId, patch)),
  };
};

/**
 * The same walk, dropping the node whose id matches from its parent's
 * `children`. A tree rooted on that node is the caller's to discard.
 */
export const pruneTreeNode = (node: Doc, docId: string): Doc => {
  if (!node.children?.length) {
    return node;
  }

  return {
    ...node,
    children: node.children
      .filter((child) => child.id !== docId)
      .map((child) => pruneTreeNode(child, docId)),
  };
};

export class ApiPlugin implements WorkboxPlugin {
  private readonly options: Options;
  private isFetchDidFailed = false;
  private initialRequest?: Request;

  static getApiCatchHandler = () => {
    return new Response(JSON.stringify({ error: 'Network is unavailable.' }), {
      status: 502,
      statusText: 'Network is unavailable.',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  };

  constructor(options: Options) {
    this.options = options;
  }

  /**
   * This method is called after the response is received.
   * An error server response is not a failed fetch.
   */
  fetchDidSucceed: WorkboxPlugin['fetchDidSucceed'] = async ({
    request,
    response,
  }) => {
    try {
      if (response.status !== 200) {
        return response;
      }

      if (
        this.options.type === 'list' ||
        this.options.type === 'item' ||
        this.options.type === 'tree'
      ) {
        const tableName = this.options.tableName;
        const body = (await response.clone().json()) as DocsResponse | Doc;
        await DocsDB.cacheResponse(request.url, body, tableName);
      } else if (this.options.type === 'update') {
        const db = await DocsDB.open();
        const storedResponse = await db.get('doc-item', request.url);

        if (!storedResponse || !this.initialRequest) {
          return response;
        }

        const bodyMutate = (await this.initialRequest
          .clone()
          .json()) as Partial<Doc>;

        const newResponse = {
          ...storedResponse,
          ...bodyMutate,
        };

        await DocsDB.cacheResponse(request.url, newResponse, 'doc-item');
      }
    } catch (error) {
      console.error('SW: ApiPlugin fetchDidSucceed DB error', error);
    }

    return response;
  };

  /**
   * Means that the fetch failed (500 is not failed), so often it is a network error.
   */
  fetchDidFail: WorkboxPlugin['fetchDidFail'] = async () => {
    this.isFetchDidFailed = true;
    return Promise.resolve();
  };

  /**
   * This method is called before the request is made.
   * We can use it to capture the body of the request before it is sent.
   * A body sent get "used", and can't be read anymore.
   */
  requestWillFetch: WorkboxPlugin['requestWillFetch'] = async ({ request }) => {
    if (
      this.options.type === 'update' ||
      this.options.type === 'create' ||
      this.options.type === 'delete'
    ) {
      this.initialRequest = request.clone();
    }

    await this.options.syncManager.sync();

    return Promise.resolve(request);
  };

  /**
   * When we get a network error.
   */
  handlerDidError: WorkboxPlugin['handlerDidError'] = async ({ request }) => {
    if (!this.isFetchDidFailed) {
      // it could be a plugin error, not a network error, so we try to do the request without the plugin.
      try {
        return await fetch(request);
      } catch {
        return ApiPlugin.getApiCatchHandler();
      }
    }

    switch (this.options.type) {
      case 'create':
        return this.handlerDidErrorCreate(request);
      case 'delete':
        return this.handlerDidErrorDelete(request);
      case 'update':
        return this.handlerDidErrorUpdate(request);
      case 'list':
      case 'item':
      case 'tree':
        return this.handlerDidErrorRead(this.options.tableName, request.url);
    }

    return Promise.resolve(ApiPlugin.getApiCatchHandler());
  };

  private queueMutation = async (request: Request): Promise<void> => {
    const requestData = (
      await RequestSerializer.fromRequest(request)
    ).toObject();
    const serializeRequest: DBRequest = {
      requestData,
      key: `${Date.now()}`,
    };
    await DocsDB.cacheResponse(
      serializeRequest.key,
      serializeRequest,
      'doc-mutation',
    );
  };

  private handlerDidErrorCreate = async (request: Request) => {
    if (!this.initialRequest) {
      return new Response('Request not found', { status: 404 });
    }

    /**
     * Queue the request in the cache 'doc-mutation' to sync it later.
     */
    const requestData = (
      await RequestSerializer.fromRequest(this.initialRequest)
    ).toObject();

    // Add a new doc id to the create request
    const uuid = self.crypto.randomUUID();
    const newRequestData = {
      ...requestData,
      body: RequestSerializer.objectToArrayBuffer({
        id: uuid,
      }),
    };

    const serializeRequest: DBRequest = {
      requestData: newRequestData,
      key: `${Date.now()}`,
    };

    await DocsDB.cacheResponse(
      serializeRequest.key,
      serializeRequest,
      'doc-mutation',
    );

    const newResponse: Doc = {
      title: '',
      id: uuid,
      created_at: new Date().toISOString(),
      creator: 'dummy-id',
      deleted_at: null,
      depth: 1,
      is_favorite: false,
      nb_accesses_direct: 1,
      nb_accesses_ancestors: 1,
      numchild: 0,
      updated_at: new Date().toISOString(),
      abilities: {
        accesses_create: true,
        accesses_manage: true,
        accesses_view: true,
        ai_proxy: true,
        ai_transform: true,
        ai_translate: true,
        attachment_upload: true,
        children_create: true,
        children_list: true,
        collaboration_auth: true,
        comment: true,
        content_patch: true,
        content_retrieve: true,
        destroy: true,
        duplicate: true,
        favorite: true,
        formatted_content: true,
        invite_owner: true,
        link_configuration: true,
        leave: true,
        media_auth: true,
        mention: true,
        move: true,
        move_to_another_tree: true,
        partial_update: true,
        restore: true,
        retrieve: true,
        search: true,
        update: true,
        versions_list: true,
        link_select_options: {
          public: [LinkRole.READER, LinkRole.EDITOR],
          authenticated: [LinkRole.READER, LinkRole.EDITOR],
          restricted: undefined,
        },
      },
      link_reach: LinkReach.RESTRICTED,
      link_role: LinkRole.READER,
      user_role: Role.OWNER,
      path: '',
      computed_link_reach: LinkReach.RESTRICTED,
      computed_link_role: LinkRole.READER,
      ancestors_link_reach: LinkReach.RESTRICTED,
      ancestors_link_role: undefined,
    };

    /**
     * Create a new document in the cache with the new id, so the client can use it while offline,
     * and it will be updated later when the request will be synced.
     */
    await DocsDB.cacheResponse(
      `${request.url}${uuid}/`,
      newResponse,
      'doc-item',
    );

    /**
     * Seed the tree for the new document, so the doc tree renders it offline
     */
    await DocsDB.cacheResponse(
      `${request.url}${uuid}/tree/`,
      { ...newResponse, children: [] },
      'doc-tree',
    );

    /**
     * Add the new entry to the cache list.
     */
    const db = await DocsDB.open();
    const [firstKey] = await db.getAllKeys('doc-list');
    if (firstKey) {
      const list = await db.get('doc-list', firstKey);
      if (!list) {
        return;
      }
      list.results.unshift(newResponse);
      await DocsDB.cacheResponse(firstKey, list, 'doc-list');
    }
    db.close();

    /**
     * All is good for our client, we return the new response.
     */
    return new Response(JSON.stringify(newResponse), {
      status: 201,
      statusText: 'OK',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  };

  private handlerDidErrorDelete = async (request: Request) => {
    if (!this.initialRequest) {
      return new Response('Request not found', { status: 404 });
    }

    /**
     * Queue the request in the cache 'doc-mutation' to sync it later.
     */
    await this.queueMutation(this.initialRequest);

    /**
     * Delete item in the cache
     */
    const db = await DocsDB.open();
    await db.delete('doc-item', request.url);

    /**
     * Delete entry from the cache list.
     */
    // Get id from url
    const url = new URL(request.url);
    const docId = url.pathname.slice(0, -1).split('/').pop();

    const listKeys = await db.getAllKeys('doc-list');
    for (const key of listKeys) {
      const list = await db.get('doc-list', key);

      if (!list) {
        continue;
      }

      list.results = list.results.filter((result) => result.id !== docId);

      await DocsDB.cacheResponse(key, list, 'doc-list');
    }

    /**
     * Drop the doc from every cached tree, and discard a tree rooted on it —
     * the same reason as the list loop above: the tree carries its own copies.
     */
    if (docId && db.objectStoreNames.contains('doc-tree')) {
      for (const key of await db.getAllKeys('doc-tree')) {
        const tree = await db.get('doc-tree', key);

        if (!tree) {
          continue;
        }

        if (tree.id === docId) {
          await db.delete('doc-tree', key);
        } else {
          await DocsDB.cacheResponse(
            key,
            pruneTreeNode(tree, docId),
            'doc-tree',
          );
        }
      }
    }

    db.close();

    /**
     * All is good for our client, we return the new response.
     */
    return new Response(null, {
      status: 204,
      statusText: 'OK',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  };

  private handlerDidErrorUpdate = async (request: Request) => {
    const db = await DocsDB.open();
    const storedResponse = await db.get('doc-item', request.url);

    if (!storedResponse || !this.initialRequest) {
      return new Response('Not found', { status: 404 });
    }

    /**
     * Queue the request in the cache 'doc-mutation' to sync it later.
     */
    await this.queueMutation(this.initialRequest);

    /**
     * Update the cache item with the new data.
     */
    const bodyMutate = (await this.initialRequest
      .clone()
      .json()) as Partial<Doc>;

    const newResponse = {
      ...storedResponse,
      ...bodyMutate,
    };

    await DocsDB.cacheResponse(request.url, newResponse, 'doc-item');

    /**
     * Update the cache list with the new data.
     */
    const listKeys = await db.getAllKeys('doc-list');

    // Get id from url
    const url = new URL(request.url);
    const docId = url.pathname.slice(0, -1).split('/').pop();

    for (const key of listKeys) {
      const list = await db.get('doc-list', key);

      if (!list) {
        continue;
      }

      list.results = list.results.map((result) => {
        if (result.id === docId) {
          result = {
            ...result,
            ...bodyMutate,
          };
        }
        return result;
      });

      await DocsDB.cacheResponse(key, list, 'doc-list');
    }

    /**
     * Update the doc wherever a cached tree holds a copy of it — its own root,
     * or nested under an ancestor — for the same reason as the list loop above.
     */
    if (docId && db.objectStoreNames.contains('doc-tree')) {
      for (const key of await db.getAllKeys('doc-tree')) {
        const tree = await db.get('doc-tree', key);

        if (tree) {
          await DocsDB.cacheResponse(
            key,
            patchTreeNode(tree, docId, bodyMutate),
            'doc-tree',
          );
        }
      }
    }

    db.close();

    /**
     * All is good for our client, we return the new response.
     */
    return new Response(JSON.stringify(newResponse), {
      status: 200,
      statusText: 'OK',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  };

  private handlerDidErrorRead = async (
    tableName: OptionsReadonly['tableName'],
    url: string,
  ) => {
    const db = await DocsDB.open();
    const storedResponse = await db.get(tableName, url);

    if (!storedResponse) {
      return Promise.resolve(ApiPlugin.getApiCatchHandler());
    }

    return new Response(JSON.stringify(storedResponse), {
      status: 200,
      statusText: 'OK',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  };
}
