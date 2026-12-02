# yhub-server

This directory contains the La Suite Docs-specific configuration for
[yhub](https://www.npmjs.com/package/@y/hub) (`@y/hub`), the collaboration
server that synchronizes Yjs documents between editors in real time.

It is not a fork of yhub — it is a thin wrapper, written in TypeScript under
`src/` and compiled to `dist/` with `yarn build` (see "Container image" below):

- `src/server.ts` — wires the pieces below into one yhub instance: the auth
  plugin, the legacy-store seed, the persistence plugins and the worker events,
- `src/config.ts` — every environment variable the server reads, parsed and
  validated at startup,
- `src/backend.ts` — the calls this server makes to the Docs Django backend, and
  the keys both ends verify each other with,
- `src/api.ts` — the custom REST endpoints mounted under `/collaboration/`,
- `src/permissions.ts` — Docs' access policy as yhub permission objects (see
  "Access control" below),
- `src/migration.ts` — everything that reads the legacy Django/S3 document store
  (both migrations described below),
- `src/env.ts` — the `*_FILE` secret indirection shared by the rest,
- `src/yhub.ts` — the couple of `@y/hub` types its package index does not export,
  plus the `AppAuthInfo` identity shape `server.ts` and `api.ts` share.

`src/server.ts`:

- starts a yhub instance (websocket sync on port 3002, backed by Redis/Valkey
  and PostgreSQL — and, when `YHUB_S3_PERSISTENCE` asks for it, a bucket the
  document blobs are stored in instead of the database, see "Document storage"
  below),
- plugs in an auth plugin that resolves users and per-document access rights
  by calling the Docs Django backend (`/api/v1.0/users/me/` and
  `/api/v1.0/documents/{id}/abilities/`; the user call is skipped for any
  caller whose `Cookie` header does not carry the backend's `docs_sessionid`
  cookie — they can only be anonymous),
- serves every route under the `/collaboration/` prefix
  (`server.apiPrefix`), including the websocket sync route
  `/collaboration/ws/v1/{org}/{docid}`,
- exposes `POST /collaboration/reset-connections/v1/{org}/{docid}` (optional
  `X-User-Id` header), for the Django backend to re-check the authorization
  of a document's connected clients when permissions change (backend wiring
  pending) — authenticated with an RS256 admin JWT issued by Django and
  verified against its JWKS (`/api/v1.0/jwks`); this route is named by no
  browser grant, so it is reachable by that admin token alone,
- exposes `POST /collaboration/create-ydoc/v1/{org}/{docid}` (optional
  `X-User-Id` header naming the user the initial content is attributed to),
  which seeds a document's initial Yjs state from a raw binary update
  (`Y.encodeStateAsUpdate` / pycrdt `get_update()` output posted as
  `application/octet-stream`), so the Django backend can create documents
  server-side. The built-in `PATCH .../ydoc/` takes the same update, but this
  one is a **strict create** — 409 when the document already has content — and
  it credits the content to `X-User-Id` instead of to the caller. Admin JWT
  only: it is a backend route, and under yhub 0.7 it was the one custom
  endpoint a signed-in editor could also reach, because it declared no
  `accessPurpose`. Reading goes through the built-in `GET .../ydoc/`, which
  since 0.5.0 answers JSON (the update base64 encoded) to a request sending
  `Accept: application/json`,
- exposes `POST /collaboration/migrate/v1/{org}/{docid}`, which replays a
  document's **full** legacy version history out of the S3 media bucket (see
  "Full migration" below) — admin JWT only, like `reset-connections`,
- exposes `POST /collaboration/restore-ydoc/v1/{org}/{docid}`, which undoes the
  deletion of a document — admin JWT only, like `reset-connections`. Deleting
  one needs nothing custom, the built-in `DELETE .../ydoc/` does it (see
  "Deletion" below); restoring has no built-in route,
- exposes `POST /collaboration/reset-ydoc/v1/{org}/{docid}`, which erases the
  content of a document and leaves its room usable — admin JWT only, and
  irreversible (see "Deletion" below),
- notifies the Django backend on
  `POST /api/v1.0/documents/{id}/content-updated/` whenever the worker
  persists new content for a document, so that lists ordered by `updated_at`
  follow the edits made here. Signed with an RS256 JWT of our own
  (`YHUB_JWT_PRIVATE_KEY`, `aud: "docs-backend"`, one minute), best effort: a
  notification the backend refuses or never receives is logged and dropped,
- publishes the public half of that key on `GET /collaboration/jwks/v1`, where
  the backend reads it. The exact mirror of the JWKS the backend publishes for
  its own tokens: neither side is configured with a copy of the key of the
  other, so either can roll its key on its own. Served unauthenticated, as any
  JWKS is,
- answers two probes, unauthenticated like the JWKS and deliberately asking
  different questions:
  - `GET /collaboration/ping/v1` → `200 {"status":"pong"}` without touching
    anything. Being answered at all proves the http channel and the event loop
    are alive, which is as far as a **liveness** check should go: restarting a
    server over a store it cannot reach would drop the websockets it is
    serving perfectly well,
  - `GET /collaboration/ready/v1` → `200 {"status":"ready","checks":{…}}`, or
    `503` with the offending store marked `unreachable`, after asking postgres
    (`SELECT 1`) and redis in parallel, each with a two second budget. A
    **readiness** failure takes the pod out of the service endpoints and leaves
    its siblings serving. Redis is asked with a write, `SET
    {prefix}:health:<hostname>` with a 30 s expiry, not a `PING`: after a
    Sentinel failover the demoted node answers `PING` and keeps yhub's
    connections, but refuses every update with `READONLY`. That state is
    reported as `readonly`. The body names the store but never the error: the
    route is public, and a postgres client will happily put its connection
    string in the message it raises — that goes to the log instead,
- mirrors the environment conventions used elsewhere in this repository
  (`*_FILE` secret indirection, `COLLABORATION_SERVER_ORIGIN` allowlist, …).

Public exposure: the browser needs the websocket `/collaboration/ws/`,
`/collaboration/ydoc/` for the http fallback, `/collaboration/activity/` and
`/collaboration/changeset/` for the editing history, `/collaboration/version/`
for named-version metadata, `/collaboration/rollback/` for restoring the
editor fragment with bounded rollback, plus
`/collaboration/jwks/v1`, which
carries public keys and nothing else. Every other route this server serves —
`prune`, `reset-connections`, `migrate`, `create-ydoc`, `restore-ydoc`,
`reset-ydoc` — is refused to a browser by the permission tables themselves (see
"Access control" below), so publishing one is no longer the security boundary it
was under yhub 0.7. Keep them off the public ingress all the same: an endpoint
that cannot be reached cannot be probed. The two probes are not worth publishing either — kubelet calls them from
inside — and the helm chart's ingress lists what it routes rather than what it
hides, so they stay in-cluster on their own.

### Access control

yhub 0.8 replaced the `'r' | 'rw' | null` access vocabulary with **permission
objects**: the auth plugin answers, per facet, what a subject may do with one
document, and yhub enforces every facet itself — on the websocket and on the
REST routes alike. Docs' whole policy is three tables in `src/permissions.ts`,
kept out of `src/server.ts` so they can be read and tested without redis and
postgres. `__tests__/permissions.spec.ts` asks them the same questions yhub's
gates ask; run it with `yarn test` (see "Tests" below).

Masks are positional `crud` strings where `-` denies, so `'-r--'` is read-only.

| Facet | Reader | Editor | Link-only reader | Admin token |
|---|---|---|---|---|
| `ydoc` | `-r--` | `-ru-` | as reader/editor | `cru-` |
| `awareness` | `-r--` | `-ru-` | as reader/editor | `-ru-` |
| `history` | `from: <access date>` | `from: <access date>`, `rollback` | — | `from: 0` |
| `history.version` | `-r--` | `-r--` | — | — |
| `delete` | — | — | — | `['soft']` |
| `endpoint.ws` | `-r--` | `-ru-` | as reader/editor | `crud` (`'*'`) |
| `endpoint.ydoc` | `-r--` | `-ru-` | as reader/editor | `crud` (`'*'`) |
| `endpoint.activity` | `-r--` | `-r--` | — | `crud` (`'*'`) |
| `endpoint.changeset` | `-r--` | `-r--` | — | `crud` (`'*'`) |
| `endpoint.version` | `-r--` | `-r--` | — | `crud` (`'*'`) |
| `endpoint.rollback` | — | `c---` | — | `crud` (`'*'`) |
| every other endpoint | — | — | — | `crud` (`'*'`) |

All three browser columns are the same document permission,
`browserDocumentPermissions`, switched on two things the backend sends:
`abilities.update` for reader-vs-editor, and `user_access_since` for whether
there is a history to read. `abilities.retrieve` decided whether there is any
access at all before either.

BlockNote 0.57 identifies timeline entries as `<from>-<to>`, including the
synthetic beginning entry whose two timestamps are equal. Restore validates
both timestamps as ordered, nonnegative safe integers and requires `to + 1`
to remain safe. The sidebar requests
`GET /collaboration/changeset/v1/{org}/{docid}` with
`from=<selected to + 1>&ydoc=true` and no finite `to`. The server clamps
the history window to the user's access date and garbage-collects older deleted
content. The browser receives current content and retained deleted content in
that bounded window, then collects only `document-store` IDs, including deleted
descendants. It sends these IDs and the same inclusive `from` to native
`POST /collaboration/rollback/v1/{org}/{docid}` using lib0-any encoding.
Other shared roots stay intact; `GET /ydoc?gc=false` remains forbidden to bounded
browser users. The client refreshes the live document from current GC state
afterwards. It does not save a named checkpoint before restoring; rollback
itself adds an update to continuous history.

Restore is additive, not an atomic replacement or an editing lock. Remote edits
can race with the changeset/rollback requests: IDs created after the bounded
snapshot can survive, and later changes to already selected IDs may be undone.
The local editor stays locked during restore, but collaborators are not locked.

The following cells are decisions rather than transcriptions:

- **`awareness: '-r--'` for a reader.** A reader receives presence and never
  publishes it — [suitenumerique/docs#2544](https://github.com/suitenumerique/docs/pull/2544),
  where a read-only connection was found to still propagate cursors even though
  its document updates were dropped. yhub enforces it on both transports: it
  drops a read-only connection's awareness message on the socket, and refuses the
  `awareness` field of `PATCH /ydoc`. This is a deliberate departure from yhub's
  own default, which grants a reader `'-ru-'` and documents read-only cursors as
  a feature. The frontend has to know it too: the http fallback provider has no
  receive-only setting, so a reader's `HttpProvider` is built with no awareness
  instance at all, or its first `PATCH` would take a 403 and close it for good.
- **No `'*'` endpoint fallback for the browser.** Only the routes above are
  named, so everything else is denied — including any endpoint a future yhub
  release adds. Under 0.7 this fence was a `purpose != null` check, which
  `create-ydoc` slipped through by declaring no purpose.
- **`history.from` is the moment the user got access**, not the beginning of the
  document. It is the backend's `user_access_since` — the earliest access they
  hold on the document or on one of its ancestors — and it is the same rule the
  version endpoints have always applied ("only those created after the user got
  access to the document"). yhub clamps `from` up to it on every
  `activity`/`changeset` read, so a client asks for whatever range it likes and
  gets back only its own share: the bound is silent, enforced server-side, and a
  stale client cannot widen it. Two properties fall out of it and are worth
  keeping true:
  - a **`gc=false` connection stays refused**, because that requires
    `from === 0` exactly and a real access date never is;
  - the ray is a **stored** bound (`DocumentAccess.created_at`), not a
    wall-clock-relative one, which is what yhub's determinism contract asks for —
    it re-derives identically on every websocket recheck instead of flapping the
    connection.
- **A reader who holds no access, only the link, gets no history.** There is no
  access row and so no date; the backend has always refused those users their
  version history for exactly that reason ("we wouldn't know from which date to
  allow them anyway"). `activity` and `changeset` are withheld together with the
  ray rather than granted alone, which would open a route that answers 403 by
  itself — and `rollback` with them.
- **`history.rollback` for an editor.** `POST /rollback` undoes every change in
  a window, and it is what the version history's restore button calls: **any
  user who may edit a document may restore it to an earlier state.** Four things
  bound that.
  - A reader cannot, twice over. yhub normalizes `rollback` to `false` unless
    `ydoc` carries `u` — it is a dead grant without the write it rides on — and
    the requirement side mirrors it. Docs additionally withholds the endpoint,
    so a reader is refused at the door rather than inside the handler.
  - Nobody can undo what happened before they arrived. Mutations *refuse* where
    reads clamp: a rollback demands a ray reaching back to its own `from`
    instead of having it moved forward silently. Every moment a user can name is
    one the timeline showed them, and that timeline starts at their access date
    — so the bound holds without trusting the client, and a rollback with no
    `from` at all, which asks to undo all of history, is refused outright.
  - Nothing is destroyed. A rollback appends an update that undoes another; what
    it undid stays in the history and can be restored again from the same panel.
  - `prune`, which does erase, stays withheld from everyone.
- **`history.version` for named versions.** BlockNote includes native version
  metadata when listing activity (`versions=true`), which requires this facet
  even if no version has been named yet. Readers and editors with history access
  may read it inside the same access-date boundary. The storage adapter omits
  `create`, `rename` and `remove`, disabling named-version mutations in the native
  sidebar, and browser permissions deny these mutations too. Publishing stays
  withheld, as do all version operations for link-only visitors.
- **`delete: ['soft']` and not `'hard'` for the admin.** yhub 0.8 made
  `DELETE /ydoc?hard=true` reachable over REST for the first time. Docs keeps
  irreversible erasure programmatic, behind `reset-ydoc` (see "Deletion").

Identity is separate from permission. `authenticate` establishes who is asking;
returning `null` there means *anonymous*, not *denied*, so every rejection in
this server is a thrown `apiError(401, …)`. An unauthenticated visitor is given
the userid `anonymous`, which is what lets them edit a public document at all:
yhub refuses the upgrade of a caller that holds the write but has no identity,
because attributions carry the userid. Every anonymous edit is therefore
attributed to that one shared author.

A caller whose `Cookie` header does not carry the backend's session cookie
(`docs_sessionid`) is anonymous without a roundtrip: the backend only ever
speaks sessions through that one cookie, so the `users/me` call could only
answer 401 for them, and the identity is resolved locally instead. Browsers
still send their other cookies (csrf, consent, …) on that header, which is why
the check is on the session cookie rather than on the header being present.

### Outdated clients (`yjs` query parameter)

A browser must announce, with `?yjs=14` on the websocket upgrade and on every
REST call, that it reads the Yjs 14 document format; `authenticate` refuses any
other with a `426` (`client-outdated`), before any backend call. A frontend
bundle built on Yjs 13, still open in a tab after the upgrade, cannot read
what Yjs 14 writes and its editor crashes on it: refused, it keeps its edits
in its local copy and syncs them once a reload brings the current bundle.
From Yjs 14 on, a bundle refused this way saves its local copy and reloads by
itself, once per bundle so that a reload serving it again does not loop. The
backend's admin token is not asked. Any other client of this server (the load
test swarm, a script) has to send the parameter too.

### Origins and cors

`COLLABORATION_SERVER_ORIGIN` is the list of origins a browser may reach this
server from, and it is passed to yhub as its `cors` configuration: yhub applies
it to the websocket upgrade *and* to every REST route, refusing a cross-origin
request from anywhere else with a `403` before authentication runs. A request
carrying no `Origin` at all is same-origin or is not a browser, and is gated by
the session cookie alone — which is why `authenticate` no longer checks the
origin itself: doing it twice would refuse exactly the requests the http
fallback makes, since a same-origin `fetch` GET sends no `Origin` header.

`credentials: true` goes with it, so that browsers may send the session cookie
on a cross-origin request. That is what the frontend's http fallback
(`@y/yhub-http-fallback`, which polls `GET`/`PATCH /collaboration/ydoc/v1/…`
when a network refuses the websocket upgrade) needs, and it is also why the
list has to be concrete: browsers reject `Access-Control-Allow-Credentials`
together with a wildcard origin. Entries are bare origins —
`https://host[:port]`, no path, no trailing slash — or yhub refuses them at
startup.

## Roles (`YHUB_ROLE`)

yhub is two halves that share the two stores and nothing else — no in-process
state, no ordering between them:

- the **server** accepts the websocket connections, serves the routes above,
  and writes every update to the redis stream,
- the **worker** claims tasks from that stream, merges the updates and stores
  the result in postgres, then trims what it persisted.

One process runs both, which is the default and what `YHUB_ROLE` unset means.
Setting it splits them, so each can be scaled on its own — the server with the
connected editors, the worker with the write throughput:

| `YHUB_ROLE` | websocket + routes | drains the stream |
| ----------- | ------------------ | ----------------- |
| unset, `all` | yes | yes |
| `server`     | yes | no  |
| `worker`     | no  | yes |

A `worker` process binds no port: no probes to give it and no service to put in
front of it. A `server` process claims no task, so a deployment of servers
alone accepts edits and never persists them — the two halves are split
together or not at all. Any other value is refused at startup rather than
guessed.

Redis consumer groups hand each task to exactly one worker, so the number of
workers is a throughput knob and nothing else: no leader, no partitioning, no
coordination between them.

`YHUB_TASK_CONCURRENCY` is the other half of that knob — see below.

## Valkey failover

yhub's redis clients only reconnect when their socket drops, and yhub offers no
way to reconnect them from outside. After a Sentinel failover they can stay on
the demoted node, which answers `PING` but refuses every update with `READONLY`:
the server stores nothing and the worker claims nothing, until the process
restarts.

Every process, in every role, therefore runs a watchdog (`src/redis-watchdog.ts`).
Every 5 s it writes the same health key as the readiness probe (see above).
When its own connection is read-only, it opens a fresh connection through the
same `REDIS` URL and writes there too, giving it 2 s to connect, handshake
included (a stalled node accepts the connection and never answers):

- the fresh connection can write → the Service now reaches the new primary:
  the process shuts yhub down (websockets closed with 4503, 5 s to drain, 15 s
  at most) and exits with 1, and kubernetes restarts it onto the new primary,
- it cannot → the Service still points at the old node, which with
  chideat/valkey-operator lasts until the operator relabels the pods (about 90 s
  in production): a restart would land there again, so the watchdog waits and
  checks again. Meanwhile the server reports `readonly` and is out of the
  Service.

An unreachable redis triggers nothing: node-redis reconnects by itself when the
socket drops. To reproduce a demoted node in the compose stack, where nothing
restarts the process (a fresh connection lands on the same read-only node):

```bash
docker compose exec yhub-valkey valkey-cli REPLICAOF 192.0.2.1 6379  # read-only
docker compose exec yhub-valkey valkey-cli REPLICAOF NO ONE          # writable
```

## Tuning

The numbers this wrapper passes to yhub and those it keeps for itself, all of
them environment variables whose defaults are what Docs ran with before they
were configurable:

| Variable | Default | What it changes |
| -------- | ------- | --------------- |
| `YHUB_TASK_CONCURRENCY` | `5` | Tasks one worker process claims at once |
| `YHUB_COMPUTE_THREADS` | node cpus − 1 | Threads of the compute pool (see below) |
| `YHUB_COMPUTE_MAX_QUEUE` | unlimited | Compute tasks that may wait for a free thread |
| `YHUB_COMPUTE_THREAD_MAX_HEAP_MB` | none | Old-generation heap of each compute thread, in MB |
| `YHUB_TASK_DEBOUNCE_MS` | `10000` | How long an update waits on the stream before a worker persists it |
| `YHUB_MIN_MESSAGE_LIFETIME_MS` | `60000` | How long persisted updates stay replayable from redis |
| `YHUB_BACKEND_REQUEST_TIMEOUT_MS` | `5000` | How long a call to the Docs backend may take before it is given up on |
| `YHUB_AUTH_TIMEOUT_MS` | `30000` | How long yhub waits for `authenticate` or `authorize` as a whole (backend calls, legacy seed) before it answers 503; raise it with `YHUB_BACKEND_REQUEST_TIMEOUT_MS` |
| `YHUB_IDENTITY_CACHE_TTL_MS` | `0` | How long a resolved `users/me` identity is reused for the same Cookie header (authz cache, off by default) |
| `YHUB_ABILITIES_CACHE_TTL_MS` | `0` | How long a `documents/{id}/abilities` verdict is served from cache before it is re-read (deleted by `reset-connections`, see the authz-cache section) |
| `YHUB_ACCESS_CACHE_TTL_MS` | `0` | How long an `accesses/me` date is served from cache before it is re-read |

### The authz cache

Off by default, the three TTLs above turn on a cache that keeps the
connection path from calling the backend on every request. The three payloads
it holds go stale differently, so each has its own layer:

- **identity** (`users/me` → userid, keyed on the SHA-256 of the whole
  `Cookie` header): kept in-process, per replica, no invalidation. Nothing on
  the backend side can name the key, and nothing needs to — a logged-out
  caller is at most one TTL stale, and the stale userid then fails closed at
  the abilities fetch, which answers 401 and denies. One nuance of that
  staleness: a caller editing a *public* document keeps their userid for up
  to one TTL after a server-side logout, so those edits stay attributed to
  the logged-out user instead of `anonymous` — access is unaffected.
- **abilities** (`documents/{id}/abilities` → the verdict): the one payload a
  stale entry would over-grant, so it lives in yhub's own redis — the one
  already carrying the document streams, shared between the replicas and never
  touched by the backend — under
  `{prefix}:authz:abilities:{{org}:{docid}}:{sha256(cookie)}`, and the
  shortest TTL bounds what any lost invalidation can leave behind. Anonymous
  callers share one entry per document (`…:anon`): what they may do is the
  document's link configuration, and nothing about them distinguishes one
  from another.
- **access** (`accesses/me` → the stored `created_at` bounding history
  reads): keyed per user, in redis like the abilities and retired by the same
  kick. Not frozen: an access removed then granted again comes back with a
  later date, and a stale earlier one would widen the history.

**Revocation stays immediate.** Every document has a *generation* in yhub's
redis (`{prefix}:authz:gen:{{org}:{docid}}`), and every entry stores the
generation it was read under next to its value. A lookup reads both with a
single `MGET` — their names are known up front — and an entry of another
generation is a miss. The backend's `reset-connections` kick — a plain HTTP
POST, it reads nothing of yhub's stores — reaches one replica, which — before
triggering the recheck — writes a new generation for that document (see
`invalidateDocumentAuthz`). That one write retires every `authz` entry of the
document on every replica: nothing is searched for or deleted, and the
retired entries expire on their own TTL. The recheck itself is distributed to
all replicas through the same redis stream, and every recheck re-runs
`authorize`, which then reads post-invalidation state. The abilities TTL is
therefore only the backstop for a lost kick, not the mechanism.

The generation is read *before* the backend is asked, and the answer is
stored under that generation: an `authorize` already in flight when the kick
lands stores its pre-revocation verdict under the retired generation, where
every later lookup reads a miss. `{org}:{docid}` is a redis hash tag, so the
keys of one document share a slot, which `MGET` requires should this redis
ever become a cluster.

A backend refusal (403/404) is cached like any other verdict: a client that
lost access costs one call per TTL, not one per poll. A backend that did not
answer is never cached — an error is not a permission decision. Concurrent
misses of one entry share a single backend call per replica, so a burst of
anonymous visitors on a cold public document costs one request.

Watch `yhub_authz_cache_lookups_total{layer,result}` alongside
`yhub_backend_request_duration_seconds{route}`: the hit rate tells you what
the cache is saving, and the remaining `users_me` / `abilities` /
`accesses_me` rates tell you what is left.

**Concurrency** multiplies with the number of processes running a worker, since
redis hands each task to exactly one of them: the two are interchangeable up to
the point where a pod runs out of memory, each task holding the document it
merges.

For a small temporary development instance, set `YHUB_TASK_CONCURRENCY=1`
and `YHUB_COMPUTE_THREADS=1`. This caps both concurrent compactions and the
compute threads used for merges and history queries; excess work queues
instead of spawning more threads. It trades throughput for lower peak CPU
and memory use without disabling persistence.

**The debounce** is the delay between an edit and its row in postgres, and the
window over which the edits of a busy document are merged into a single task.
Lowering it persists sooner and compacts more often; raising it does the
reverse. yhub's own default is 120s, which is a long time to lose when a pod is
killed, hence the 10s here.

**The message lifetime** is not a durability setting: the trim stops at the
older of that age and the point postgres already holds, so nothing unpersisted
is ever dropped. It buys how much recent history a server can replay from redis
instead of reading the document back out of postgres, and it is paid for in
redis memory.

**The backend timeout** bounds the calls made to the Docs backend on the
connection path (`users/me`, `documents/{id}/abilities`, `accesses/me`; the
`content-updated` notification has its own fixed 5s). A call cut by it answers
the caller with a retryable 503, never with a permission decision, and books
as `timeout` in `yhub_backend_request_duration_seconds`. The right value is
relative to the backend's latency under load: below its p99 every new
connection fails while the backend is merely slow, far above it a hanging
backend holds the websocket upgrades open again. An upgrade chains up to three
of these calls, so it may take three times this value before it fails.

All of them are refused at startup, like an unknown role, when they are not whole
numbers in range (`YHUB_TASK_CONCURRENCY must be an integer >= 1 (got "abc")`):
`Number()` would otherwise read a typo as `NaN` and hand it to yhub, which
takes it — a worker that claims nothing, or a stream that is never trimmed,
with nothing in the logs to say so. Unset and empty both mean the default, so a
kubernetes variable left blank behaves as if it were absent. The effective
values are logged at startup, next to the role:

```json
{"role":"all","server":true,"worker":true,"taskConcurrency":5,"computeThreads":7,"computeMaxQueue":null,"computeThreadMaxHeapMb":null,"s3Bucket":null,"taskDebounceMs":10000,"minMessageLifetimeMs":60000,"backendRequestTimeoutMs":5000,"msg":"yhub configuration"}
```

### The compute pool

yhub runs the heavy Yjs work in a pool of worker threads: the merge of a
compaction, the initial sync of a large document, the history and the
rollbacks. Updates of 5 kB or less are merged on the main thread. Every thread
is a V8 isolate with a heap of its own. Without these three settings, yhub:

- sizes the pool from `os.cpus()`, which counts the cores of the **node** and
  not the pod's share: 7 threads on an 8-core node, 15 on a 16-core one,
- spawns the threads as load comes and never stops them, so the memory of a
  busy pod ratchets up and does not come back down,
- caps neither their heap nor the tasks waiting for one. The pod is bounded by
  its OOM killer alone, and one oversized document kills the whole process:
  every websocket of a server, every compaction in progress on a worker.

`YHUB_COMPUTE_THREADS` is how much compute runs in parallel, and how many heaps
the memory limit of the container has to hold. A worker's compactions beyond
it wait for a thread, so it also caps what `YHUB_TASK_CONCURRENCY` buys.

`YHUB_COMPUTE_THREAD_MAX_HEAP_MB` turns a document whose merge outgrows the
heap into the death of one thread: its task fails and the thread is replaced,
while the process and the other threads carry on. A failed compaction is
claimed again after `YHUB_TASK_DEBOUNCE_MS`, and fails again for as long as the
document stays too big.

It bounds the old generation of each thread, and nothing else. The updates a
thread merges are ArrayBuffers, which live outside the heap: a thread limited
to 256 MB holds 1.2 GB of them without being stopped. The documents waiting in
the queue, the young generation of each heap and node itself come on top too.
`YHUB_COMPUTE_THREADS` times this value is therefore only the old-generation
subtotal of the threads. Size the memory limit of the container above it plus
the main thread, with headroom for all of the above, and read the peak of
`process_resident_memory_bytes` to check. A document big enough is still able
to get the pod OOM-killed through its buffers: the limit makes that rarer, it
does not rule it out.

V8 applies `--max-old-space-size` and `--max-heap-size` to every thread, above a
thread's own limit, so this setting would do nothing next to either flag.
Setting it while the command line or `NODE_OPTIONS` carries one (quoted or not,
with one dash or two) is refused at startup; drop the flag.

`YHUB_COMPUTE_MAX_QUEUE` bounds the tasks waiting for a thread, each holding
its documents in memory meanwhile. A task beyond it is refused: a REST call
answers 503, the initial sync of a websocket closes with 1013, and a
compaction is claimed again later. On a worker the queue is
already bounded by `YHUB_TASK_CONCURRENCY`, so this one is for the servers.

`yhub_compute_threads`, `yhub_compute_threads_busy` and
`yhub_compute_queued_tasks` show how the pool is used: threads always busy with
tasks queued means more threads, or more replicas.

## Document storage (`YHUB_S3_PERSISTENCE`)

Every compaction writes one row in `yhub_ydoc_v1`, and that row carries four
blobs: the garbage-collected document, the one that keeps its history, the
content map and the content ids. By default they are `bytea` columns — the
whole corpus lives on the database disk, which is the configuration Docs has
been running and what this server does when nothing below is set.

Naming a bucket plugs yhub's own S3 persistence plugin (`S3PersistenceV1`,
shipped with `@y/hub`) into the chain it consults before writing a blob and
before reading one back. `YHUB_S3_PERSISTENCE=true` then sends the blobs to that
bucket, the row keeping a reference to them and `<column>_is_reference` saying
which of the four it is: postgres holds the index of the documents, the bucket
holds their bytes.

The two are deliberately separate. **The plugin is attached whenever the bucket
is configured, on or off**, because reading is the half that must never be taken
away: the objects an earlier run wrote are the only copy of those versions, and
a row pointing at one is unreadable without the plugin that wrote it. Turning
the toggle off stops the writing — new blobs go back to postgres — and leaves
the reading alone. Keep the settings in place for as long as the bucket holds
anything.

| Variable | Required | What it is |
| -------- | -------- | ---------- |
| `YHUB_S3_PERSISTENCE` | — | `true` to write new blobs to the bucket (default: postgres) |
| `YHUB_S3_ENDPOINT_URL` | yes | Endpoint of that bucket, without a path (e.g. `https://s3.example.com`) |
| `YHUB_S3_ACCESS_KEY_ID` | yes | Key with read, write and delete on the bucket (or `…_FILE`) |
| `YHUB_S3_SECRET_ACCESS_KEY` | yes | Secret of that key (or `…_FILE`) |
| `YHUB_S3_BUCKET_NAME` | yes | Name of the bucket. No default: a typo would create one |
| `YHUB_S3_REGION_NAME` | no | Region, when the provider needs one told rather than discovered |

"Required" means required *as a set*: name one of them and the rest are a
startup error naming what is missing, rather than a client that ends up
anonymous or against the wrong host and only says so on the first compaction —
which is a background task, so the failure would show up as documents quietly
not being persisted. Naming none of them, with the toggle off, is the one
configuration with no plugin at all: postgres alone, and no object anywhere that
would need reading back. The bucket is logged next to the role
(`"s3Bucket":"yhub-storage","s3Writes":false` — a bucket that is only read).

This is a **third** bucket, and it is deliberately configured apart from the
other two: the backend's media bucket (`AWS_S3_*`, Django's own settings) and
the legacy document store the migrations read (`LEGACY_S3_*`, see below). They
may sit on three providers with three sets of credentials, and each is read by
the process it belongs to.

A few things worth knowing before turning it on:

- **the settings are what must not be dropped, not the toggle.** A row pointing
  at an object is unreadable without the plugin, and yhub reports such a version
  as having no content rather than as an error — so removing the `YHUB_S3_*`
  settings from a deployment whose bucket holds anything makes those documents
  come back *empty*, silently. `YHUB_S3_PERSISTENCE=false` is the safe way to
  stop using the bucket, and it goes both ways: rows written while it was off
  keep their bytes inline and are served exactly as they were,
- **the bucket is created at startup** when it does not exist, so the
  credentials need `HeadBucket` and, the first time, `CreateBucket`. It is
  checked on every boot — including a boot with the toggle off, which is what
  makes a wrong endpoint or a wrong key fail loudly and immediately rather than
  on the first document that needs reading back,
- **both halves need it.** The worker writes the blobs and the server reads
  them back, so a split deployment (`YHUB_ROLE`) configures the bucket on both
  — in the helm chart the worker inherits `yhub.envVars`, so there is nothing
  to repeat,
- **every branch is offloaded.** The bucket is where the blobs of a document
  belong whatever branch they were written on. This is the one thing the toggle
  moves: `branches` is every branch when it is on and none when it is off, a
  plugin that goes on retrieving and deleting what is in the bucket and adds
  nothing to it,
- **objects are deleted late.** When a version's row is dropped (pruning, a
  reset, a hard deletion), the object is removed about ten seconds later, so
  that readers holding the reference are not left with a 404. A delete that
  fails is logged and forgotten: the bucket may accumulate objects no row names
  anymore, and nothing collects them,
- **on a versioned bucket, the version is what gets deleted.** A plain delete
  there deletes nothing — it writes a delete marker over the object and keeps
  every version underneath it, so the blobs of every compaction ever made would
  stay, and so would a document someone asked to erase. The plugin records the
  version id it wrote and the delete names it (`deleteVersions`, on), which
  removes the bytes for real — on AWS that is `s3:DeleteObjectVersion`, which a
  policy granting `s3:DeleteObject` alone does not cover,
- the objects are Yjs blobs keyed by
  `id:ydoc:v1/{org}/{docid}/{branch}/{gc}/{clock}` (and `id:contentmap:v1/…`,
  `id:contentids:v1/…`) — one object per version and per column, not one file
  per document, and **not** a format anything but yhub reads. It is a storage
  backend, not an export and not a backup.

In the dev stack the variables are in `env.d/development/yhub`, pointing at the
same minio the rest of the stack uses with a bucket of its own
(`yhub-storage`), and the toggle is off — the plugin is attached and reads that
bucket, the compactions go to postgres. Flipping `YHUB_S3_PERSISTENCE` to true
and restarting the service is enough to exercise the writing path. The bucket is
made by the `createbuckets` job of `compose.yml` rather than by this server, and
made *versioned*, so what is exercised is what a deployment runs rather than a
simpler case. Watch it with `mc ls --versions --recursive impress/yhub-storage`
from an `mc` container on the stack's network.

## Metrics (Prometheus)

Off by default. With `PROMETHEUS_METRICS_ENABLED=true` every process — the
server and the worker alike — serves its metrics on a port of its own:

| Variable | Default | What it changes |
| -------- | ------- | --------------- |
| `PROMETHEUS_METRICS_ENABLED` | `false` | `true` to collect the runtime metrics and start the listener |
| `PROMETHEUS_API_KEY` | — | Bearer token a scraper has to present (or `…_FILE`). **Required** when enabled: starting without it is an error |
| `PROMETHEUS_METRICS_PORT` | `9464` | Port of the listener |
| `PROMETHEUS_METRICS_PATH` | `/metrics` | Path it answers on, and the only one |

The listener is not yhub's server. The worker role binds no port, so a route
under `/collaboration/` would leave the persistence half without metrics; and
what is under `/collaboration/` is what an ingress publishes. It answers `GET`
on that one path to `Authorization: Bearer <PROMETHEUS_API_KEY>`, compared in
constant time, and `401` to anything else — the contract of the backend's
`/metrics` (`documentation/metrics.md`). The path is configurable so that one
ingress can publish the backend, the server and the worker side by side on
distinct exact paths, without rewriting anything.

What is measured, every sample labelled with the `hostname` and the `role` of
the process, and **never** with a document or a user:

| Metric | Labels | What it tells |
| ------ | ------ | ------------- |
| `yhub_ws_connections`, `yhub_rooms` | | Websockets, and documents with at least one, on this replica |
| `yhub_redis_writable` | | `1` when this process can write to redis, `0` when it cannot: still connected to a replica after a failover, or redis unreachable. Asked at scrape time with the readiness write. Alert on it: a `0` that lasts means the watchdog is waiting for the Service to follow the new primary (see "Valkey failover") |
| `yhub_auth_duration_seconds` | `phase` (`authenticate`, `authorize`), `endpoint`, `result` (`ok`, `denied`, `unavailable`, `error`) | What admitting a caller costs — backend calls and legacy seed included. It runs on every websocket upgrade, recheck, REST call and fallback poll |
| `yhub_backend_request_duration_seconds` | `route` (`users_me`, `abilities`, `accesses_me`, `content_updated`), `status` (http status, `timeout`, `error`) | The calls made to the Docs backend |
| `yhub_backend_requests_inflight` | `route` | Backend calls not answered yet: what piles up when the backend slows down |
| `yhub_worker_pending_tasks` | | Compactions waiting on the redis queue. One queue for the whole deployment: read it with `max`, never `sum` |
| `yhub_worker_task_duration_seconds` | `result` (`ok`, `error`) | Duration of the compactions |
| `yhub_worker_tasks_inflight` | | Compactions running, out of `YHUB_TASK_CONCURRENCY` |
| `yhub_compute_threads`, `yhub_compute_threads_busy` | | Live threads of the compute pool, out of `YHUB_COMPUTE_THREADS`, and those computing a task |
| `yhub_compute_queued_tasks` | | Compute tasks waiting for a free thread, out of `YHUB_COMPUTE_MAX_QUEUE` |
| `yhub_doc_updates_total` | | Compactions that found new content, i.e. `content-updated` notifications |
| `yhub_seed_duration_seconds` | `result` (`seeded`, `empty`, `failed`) | Soft migrations, from the S3 read to the postgres write |
| `yhub_seeds_inflight`, `yhub_seed_rejected_total` | | Soft migrations running, and refused because the replica was at its maximum |
| `nodejs_*`, `process_*` | | The node runtime. `nodejs_eventloop_lag_seconds` is the one to watch: one thread serves every socket of a replica |

`yhub_ws_connections` and `yhub_rooms` are read off yhub's own bookkeeping of
its subscriptions (`stream.subs`), which is not a published API: a yhub upgrade
that renames it turns both into zeros rather than failing anything.

Not measured, because yhub has no hook for it: messages and bytes per
connection, and close codes. Read those off the ingress controller and the
valkey exporter.

## Error reporting (Sentry)

`src/sentry.ts` is preloaded by the start command
(`node --import ./dist/sentry.js dist/server.js`), the way y-provider does it:
the SDK hooks the modules it instruments as they are loaded, so it has to be
there before `server.ts` imports anything. A deployment that overrides the
command of the container has to keep the `--import`.

| Variable | Default | What it changes |
| -------- | ------- | --------------- |
| `SENTRY_DSN` | — | Where to report. Unset: nothing is reported and the SDK is not loaded (or `…_FILE`) |
| `SENTRY_ENVIRONMENT` | `production` | Environment the events are reported under |
| `SENTRY_RELEASE` | detected | Release the events are reported under |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Share of the traces that are sent, `0` to `1` |
| `SENTRY_PROFILES_SAMPLE_RATE` | `0` | Share of the processes that profile their sampled traces, `0` to `1` |

A rate that is not a number between 0 and 1 is a startup error.

What is reported:

- uncaught exceptions and unhandled rejections. The process still ends on an
  unhandled rejection, as it does without Sentry: the SDK's default would
  report it and carry on;
- every `error` and `fatal` line of the logger, with its fields as context.
  yhub and this wrapper share one pino logger, and that is where a failed
  upgrade, compaction or migration ends up — none of them is thrown to anything
  that could report it. `warn` lines (a backend that did not answer, a lost
  `content-updated` notification) are not sent.

Every event carries the tags `application: yhub-server` and `role` (the
`YHUB_ROLE` of the process), the server and the worker being one image.

Traces are of limited use here: the websocket server is uWebSockets.js, which
the SDK does not instrument, so there is no span for an upgrade or a message.
What is traced is the outgoing side — the calls to the backend, postgres,
redis — when something starts a trace around them.

## Tests

`yarn test` runs the **vitest** suite under `__tests__/*.spec.ts`
(`yarn test:watch` for the watcher), none of which needs redis, postgres or S3:

- `__tests__/migration.spec.ts` drives `maybeMigrate` and `fullMigrate` end to
  end with `@aws-sdk/client-s3` and the yhub instance faked and `@y/y` real, so
  the content maps under assertion are the real ones — plus the module-load
  validation (`SOFT_MIGRATION`, the `LEGACY_S3_*` checks, addressing style),
- `__tests__/config.spec.ts` loads `src/config.ts` against a stubbed environment
  and checks what it parses and what it refuses (`YHUB_ROLE`, the numeric knobs,
  the origin allowlist, `PORT`),
- `__tests__/backend.spec.ts` covers `src/backend.ts` with `global.fetch` spied:
  the headers `backendFetch` sends, the status it tags on a failure, and the
  public-only JWK derived from `YHUB_JWT_PRIVATE_KEY`,
- `__tests__/server.spec.ts` covers the boot contract of the composition root:
  the S3 configuration `src/server.ts` refuses (a half-configured bucket) and the
  configuration it hands `createYHub` when it accepts (the role split, the
  persistence plugins, the endpoint array),
- `__tests__/permissions.spec.ts` asks the policy tables the same questions
  yhub's gates ask, through the real `@y/hub/permissions` pipeline (a subpath
  export, no redis/postgres pulled in).

Shared fakes live in `__tests__/_helpers.ts`. `yarn typecheck` type-checks
`src/` and the specs; `yarn lint` runs ESLint. CI does not run the unit suite
yet; the pytest-driven integration suite in `.github/workflows/impress.yml`
exercises a real collaboration server (built with `yarn build`).

Yarn on the host is optional: the `yhub` dev image ships it with every
dependency, and its working directory `/app` is this directory. From the
repository root:

```bash
docker compose exec yhub yarn <cmd>                                     # yhub running
DOCKER_USER=$(id -u):$(id -g) docker compose run --rm --no-deps yhub yarn <cmd>  # otherwise
```

`DOCKER_USER` as the Makefile passes it, or `run` uses uid 1000 and the files
it writes in the bind-mounted sources (`yarn build`) are not yours. After a
change to `package.json` or `yarn.lock`, rebuild the image and renew its
volumes (see "Container image").

## Container image

The `Dockerfile` has two final stages, like the other services of this
repository. The development one is fed by a `yhub-deps` stage (full install +
`src/`); the production one takes the output of `yarn build` from the
`yhub-builder` stage, built on `yhub-deps`, and the dependencies from
`yhub-production-deps` (`yarn install --production`):

- `yhub-development` — what the `yhub` service of `compose.yml` builds. It
  starts the server through `yarn dev` (nodemon), and compose bind-mounts
  `src/yhub-server` over `/app`: **editing anything under `src/` recompiles
  (`tsc`) and restarts the server**. Watch it happen with
  `docker compose logs -f yhub`. A type or syntax error stops at
  `app crashed - waiting for file changes` and the next save starts the server
  again,
- `yhub` — the production image, on Google's distroless Node image
  (`gcr.io/distroless/nodejs22-debian13`): production dependencies only, the
  compiled `dist/` copied from the builder, `node dist/server.js`, and an
  un-privileged user (kubernetes runs the pod with `runAsNonRoot`). It has no
  shell, no package manager and only the Debian packages Node needs, which
  keeps the vulnerability scan of the CI quiet. `node` is on the `PATH`, and
  there is no entrypoint: a `command` set in kubernetes is the whole command.
  To look inside a running pod, use an ephemeral container
  (`kubectl debug --target`).

The base image is Debian 13 (trixie) everywhere: the prebuilt binaries of uws,
the websocket server of yhub, need glibc 2.38 or later and have no musl build.

Both are built **from the repository root**, like every other image here:

```
docker build -f src/yhub-server/Dockerfile --target yhub .
```

nodemon rather than node's own `--watch`: the latter watches inodes, so it
stops seeing a file as soon as it is replaced by a rename — which is what `git
checkout` and most editors do when saving. The one-second `delay` (in
`nodemon.json`) debounces partial writes, so a branch switch recompiles and
restarts the server once, after the files have settled.

Only source edits are picked up live. A dependency change (`package.json`) is a
rebuild, and `node_modules` and the compiled `dist/` live in anonymous volumes
that survive a plain recreate, so they need renewing:

```
make build-yhub
docker compose up -d --force-recreate --renew-anon-volumes yhub
```

## Database schema (`yarn init-db`)

yhub never runs DDL from the server or the worker, so the schema is created by
the script it ships (`node_modules/@y/hub/bin/init-db.js`), wrapped here as
`yarn init-db`. It reads `POSTGRES` from the environment, creates the
database when it does not exist, then every table and index the **installed**
yhub version needs. It is idempotent, so re-running it is always safe.

Run it whenever `@y/hub` is upgraded — releases that add a table or a column
say so in their changelog, and the server fails on every document read until
the DDL is applied (`relation "yhub_ydoc_tombstones_v1" does not exist`, for
instance). Nothing in this repository copies the schema, so an upgrade is
`package.json` plus this script and nothing else.

The connection is not encrypted unless the url asks for it. A server that only
has `hostssl` rules in its `pg_hba.conf` — the default of the Zalando/Spilo
operator — answers `pg_hba.conf rejects connection for host ..., no
encryption`: append `?sslmode=require` to `POSTGRES`
(`postgres://user:pass@host:5432/yhub?sslmode=require`), or
`?sslmode=verify-full` when the certificate of the server is signed by an
authority Node trusts (`NODE_EXTRA_CA_CERTS`). The server, the worker and
`init-db` all read the same url, so the parameter is set once.

The helm chart runs it as a job, through `node dist/init-db.js
--attempts=60 --delay-seconds=5` (`src/init-db.ts`): that reruns it until it
succeeds, since nothing in the chart waits for the postgres server to be up.
The loop is in Node because the production image has no shell. It is also the
command to run with that image, which has no yarn either.

From the repository root, `make migrate-yhub` runs it against the dev stack —
the counterpart of `make migrate` for the Django database. `make bootstrap`
already includes it, so a fresh checkout needs nothing extra; an upgrade is
`make migrate-yhub` and restart the service.

## Deletion

A soft deletion in Docs is no longer reported to this server: the room stays
alive, its access re-checks — the backend answers read-only for a deleted
document — keep it so for everyone, and the reset of connections the deletion
queues (`reset_service_connections_on_commit`) closes the clients still
connected with edit rights. Tombstoning the room here would make the document
unreachable from the editor, which the trashbin and the restore feature need.

The routes below remain what they are: `delete_ydoc` still reports the
documents deleted for good from the database (`delete_service_documents`) and
the duplicates of a failed duplication, and `restore_ydoc` is the safety net
the backend's restoration walk (`sync_service_restorations_in_cascade`) keeps
running: nothing tombstones the room of a soft-deleted document anymore, and
only this call lifts a tombstone laid out of band.

Deleting is `DELETE /collaboration/ydoc/v1/{org}/{docid}`, built into yhub
0.6.0. It is a **soft** deletion: the deletion is recorded, the clients editing
the document are disconnected (websocket close code 4404) and every route
answers 404 for it (`{"code": "doc-deleted"}`, which a document that was never
written does not — that one answers an empty document), but its content is left
untouched. Deleting twice keeps the date of the first deletion.

Restoring is the custom `POST /collaboration/restore-ydoc/v1/{org}/{docid}`
above: yhub 0.6.0 has no built-in route for it. The content was never touched,
so the document comes back with its whole history. Restoring one that is not
deleted answers 200 and changes nothing, which is what lets the backend restore
a subtree without asking what became of each document in it — and what lets the
restoration walk skip the documents that stay deleted, instead of tombstoning
them.

Erasing the content for good is a third operation (`YHub.deleteDoc(docRef, {
hard: true })`). yhub 0.8 exposes it over REST as `DELETE .../ydoc?hard=true`,
gated by the `delete` facet — and the admin token is granted `['soft']` only, so
in Docs that request is refused and the erasure stays reachable from inside this
process alone, through `reset-ydoc` below. It is not what deleting a document in
Docs does: a soft-deleted one simply stops being restorable after
`TRASHBIN_CUTOFF_DAYS`, and its content is kept. Note that a hard deletion is
final for that room — the docid can never be written again, and `restore-ydoc`
answers 409 for it.

### Resetting (`POST /collaboration/reset-ydoc/v1/{org}/{docid}`)

One caller does erase content: the backend's `clean_document` command, which
resets the onboarding sandbox. It empties a document rather than deleting it —
the Django document keeps its id and goes on being edited — so neither deletion
fits: a soft one answers 404 for a document that still exists, and a hard one is
final for the room.

This endpoint hard-deletes and then drops the deletion record, which is what
leaves the room writable again. That order matters: the record is also the
barrier that refuses every write while the erasure runs, so a compaction that
was already merging cannot put the content back. Compaction is disabled for the
room around the whole sequence, and the content is read back afterwards — if it
reappeared, the erasure runs once more, and the endpoint answers 500 rather than
report an erasure it did not achieve.

Irreversible, admin JWT only, and backend-internal.

**Erasing a room does not erase the copies of it.** The editors are disconnected
(close code 4404), but a Yjs client holds the whole document in memory: one that
reconnects with its copy syncs it back into the empty room, and the content is
returned. The room accepting writes again is what makes this a reset rather than
a deletion, so the room itself cannot refuse them.

Connected clients could be dealt with, and deliberately are not: broadcasting an
update that deletes everything, before the kick, empties them for good — a Yjs
client with garbage collection on (what an editor runs, Docs refuses `gc=false`
connections to users) drops the deleted content rather than keeping it as
history, so it has nothing left to push back. What that does not cover is a
client that was offline or backgrounded at that moment, which comes back with
its copy intact either way.

So: reset a document when nobody is editing it, and have anyone who was reload
the page.

## Soft migration (`SOFT_MIGRATION=true`)

Documents were historically stored by the Django backend in the S3 media
bucket, as UTF-8 text that is the base64 encoding of a raw Yjs update, at key
`{document-uuid}/file`. With `SOFT_MIGRATION=true`, this server migrates those
documents into yhub lazily, on first access:

1. After a caller's document authorization succeeds — a user's, or the
   backend's own admin JWT, so a server-side read never sees an *empty*
   document where legacy content exists — the auth plugin checks
   whether yhub already has content for the room — the migrated set written by
   the full migration (below), then a bare postgres `SELECT` (persisted rows),
   then the valkey stream (uncompacted `ydoc:update:v1` messages), then the
   `SELECT` again to close the compaction race. Verdicts are cached in-process
   (existing docs 10 min, empty docs 60 s, failures 5 min).
2. If the room is unknown, the legacy object is fetched from S3 whole,
   whatever its size (10 s timeout for the request and its body), decoded,
   and stored as a postgres row at the current clock — not appended to the
   stream — attributed to the `system` identity with a `migration=s3` custom
   attribution. This completes before the websocket upgrade resolves, so the
   initial sync always includes the seeded content. First access to an
   unmigrated document is therefore slower by one S3 round-trip plus one
   compute pass.

   **A seed carries no timestamp.** Its contentmap has `insert`/`delete` and
   `migration=s3` but deliberately no `insertAt`/`deleteAt`: a lazy seed is not
   an editing event, and the only honest timestamps for legacy content are the
   S3 version times that the full migration writes. This is why it is a row:
   yhub stamps every stream message with its stream time when it reads it, and
   an empty contentmap is no way out either — the row's `contentids` are what
   the websocket's sync step 2 diffs the client's deletes against, so without
   them the first editor would be credited with every legacy delete. Stamping
   the seed would
   put a second `insertAt` on the same ids — persisted contentmaps are merged,
   not de-duplicated — and `activity` would report whichever the (unordered)
   row scan happened to put last. The practical consequence: seeded content
   produces **no `activity` entry** and is skipped by `from`/`to`-filtered
   `changeset`/`rollback`/`prune` queries until the full migration supplies the
   real history. Unfiltered queries, `by=system` and
   `withCustomAttributions=migration:s3` still match it.
3. Concurrent first-connections are collapsed: an in-process in-flight map, a
   per-room valkey lock (`{prefix}:softmigrate:*`, 30 s TTL), and a cap of 20
   concurrent seeds per replica (excess connections fail fast and retry).

Guarantees and failure behavior:

- **Missing S3 object is not an error** — that is the brand-new-document case
  (Django writes no object until the first content save); the room simply
  starts empty.
- **Seeding never decides access** — the backend's answer does. What a failure
  changes is only what the room contains, and the two kinds are treated
  differently (yhub 0.5.0 error semantics):
  - **The legacy object cannot be migrated** — it does not decode, or it
    exceeds the size we will load. Retrying cannot change that, and nobody can
    repair the object from the outside, so refusing would make the document
    permanently unopenable. It opens as a *new* document instead. The cause is
    logged once per attempt (`seed.failed`, with the bucket, key and stack) and
    every subsequent access logs a `seed.skipped` warning, because the caller
    is now editing beside legacy content that stayed behind in S3.
  - **Everything else** — network error, timeout, seed backpressure, and every
    way S3 can refuse (`AccessDenied` on a rotated key, `NoSuchBucket` on a
    misconfigured name, a region redirect). The same request later may well
    succeed, so it answers `503` and clients retry with backoff.

  The split is deliberately asymmetric: only a failure raised while
  *interpreting bytes we already hold* counts as permanent, and it is marked as
  such at the throw site. Everything else is retryable by default. An allowlist
  of retryable errors would have to enumerate every way the store can say no,
  and each case it missed would be read as "this document has no content" and
  open the room empty over content that is alive in S3 — one misscoped
  credential would fork the corpus. Guessing wrong this way costs a retry;
  guessing wrong the other way costs the document.

  A cached failure verdict prevents retry storms from hammering S3 — permanent
  failures (objects that do not decode) for 5 minutes, transient ones (network
  errors, timeouts) for 15 seconds, and per-replica seed backpressure (more
  than 20 concurrent seeds) is not cached at all, so the client's next retry
  goes through.
- **Seeding is idempotent**: the legacy S3 snapshots are frozen (the
  frontend no longer PATCHes content snapshots to Django) and share one Yjs
  lineage with everything in yhub, so duplicate or concurrent seeds merge as
  CRDT no-ops. Losing valkey before compaction merely makes the next access
  re-seed from S3. Note that edits made *after* a document was migrated live
  only in yhub — a re-seed after total yhub data loss restores the
  pre-migration snapshot, nothing newer.
- **`SOFT_MIGRATION=false` does not undo anything** — migrated documents
  stay correct in yhub — but since the frontend's client-side seeding was
  removed along with the content GET/PATCH endpoints, an unmigrated legacy
  document then opens as an *empty* room. Keep the flag on until a backfill
  has migrated the full corpus.

Configuration: `LEGACY_S3_ENDPOINT_URL`, `LEGACY_S3_ACCESS_KEY_ID`,
`LEGACY_S3_SECRET_ACCESS_KEY` (both with `*_FILE` indirection), optional
`LEGACY_S3_REGION_NAME` (`us-east-1` when unset, which every S3-compatible
provider answers to), `LEGACY_S3_SIGNATURE_VERSION` (see below), and
`LEGACY_S3_BUCKET_NAME` (defaults to Django's dev default
`impress-media-storage`; production uses a different bucket name and must set
it explicitly). The server refuses to boot when the flag is set without
endpoint and credentials. In development they come from
`env.d/development/yhub`, which holds everything this server reads but the
database url — that one is in `env.d/development/yhub-postgres`, beside the
credentials it spells out. Both have a `.local` counterpart, not committed,
that `make create-env-local-files` creates.

The bucket is read with the **AWS SDK for JavaScript v3**
(`@aws-sdk/client-s3`), the same library family boto3 is to Django, so the
provider quirks the backend already deals with apply here too. Two settings
follow from that:

- `LEGACY_S3_SIGNATURE_VERSION` — the counterpart of Django's
  `AWS_S3_SIGNATURE_VERSION`, since a provider expecting the other signature
  answers `403`, which reads exactly like wrong credentials. It defaults to
  `s3v4` and accepts `s3v4` or `v4`. **SigV2 (boto3's `s3`) is not available**:
  the AWS SDK v3 dropped it, so asking for it fails at boot instead of signing
  the other way and being bounced,
- addressing style is chosen from the endpoint: path style (`{host}/{bucket}`)
  everywhere but `amazonaws.com`, which prefers virtual-host style. Self-hosted
  providers have no per-bucket DNS record, so path style is what they need.

The prefix is deliberate: these name **the bucket this server migrates out
of**, which is the backend's media bucket and not the one yhub will persist
into once the S3 persistence plugin is enabled. That one gets a set of its own,
and the two are free to be different buckets, on different providers, with
different credentials. Nothing here reads the backend's `AWS_S3_*` settings —
a pod that carries them, for the backend's own reasons, must not quietly
migrate documents out of whatever they point at.

Operational notes:

- Use **read-only, bucket-scoped S3 credentials** in production — never the
  backend's read-write keys; this process terminates untrusted traffic. On
  AWS the credentials must include `s3:ListBucket` on the bucket in addition
  to `s3:GetObject`: without it, S3 reports a missing object as
  `403 AccessDenied` instead of `404 NoSuchKey`, and every brand-new document
  would fail closed instead of starting empty.
- `LEGACY_S3_ENDPOINT_URL` must not contain a path (the minio client cannot
  address a base path); the server refuses to boot otherwise.
- After manually wiping a room's yhub state (postgres row + stream key),
  **restart yhub** so the in-process verdict cache cannot serve a stale
  "exists" and suppress the re-seed.
- Lazy migration never finishes on its own: documents that are never opened
  stay in S3 forever, and they are only reachable through this flag now that
  the frontend's client-side seeding is gone. Running `migrate` (below) over
  the corpus is the intended completion path. Only after that backfill may
  `SOFT_MIGRATION` be turned off.

## Full migration (`POST /collaboration/migrate/v1/{org}/{docid}`)

The media bucket is versioned, so `{docid}/file` keeps every snapshot Django
ever wrote — that is the version history the backend used to expose at
`/documents/{id}/versions/`, and which nothing writes to any more. The lazy seed
above replays only the newest one, so a soft-migrated document lands in yhub as a
single `system` change with no timestamp and its past is gone.

This is what makes the backfill user-visible rather than housekeeping. The
frontend's version history is built from `activity`, so until a document has been
migrated in full its history begins at the moment it reached yhub: the snapshots
are still in S3, but nothing reads them. Running the backfill is what gives those
documents their past back.

`migrate` replays the whole history instead. It lists the object's versions and
applies them, oldest first, to a single `Y.Doc({ gc: false })`; after each one
it credits the ids that version introduced (and the ones it deleted) with
**that version's own S3 timestamp**. `GET
/collaboration/activity/v1/{org}/{docid}?group=false` then reports one entry per
S3 version, at the same timestamps the backend's version listing reports as
`last_modified` — which is what lines the two up, and what makes the two lists
comparable when checking a backfill. (Pass `group=false`: the default grouping
merges changes by the same author less than a second apart, which would fold
versions saved in quick succession into one entry. The frontend asks for the
opposite — a minute of grouping — because it wants a readable history rather
than a faithful one; use `group=false` to compare, not what the browser sends.)
`gc: false` is what preserves content that later versions deleted — most of
what makes a history worth keeping.

Since yhub 0.5.0 the built-in endpoints also speak JSON on request, so a
non-JavaScript caller can read that timeline without a lib0 decoder: send
`Accept: application/json` and `activity`/`changeset` answer
`application/json` (binary fields base64-encoded) instead of
`application/x-lib0any`.

The result lands as **one new row in `yhub_ydoc_v1` at clock `0`**, written
through `yhub.persistence.store`. Nothing is deleted and nothing goes on the
redis stream: the migration is purely additive. Clock `0` is what makes that
safe —

- `store` is `ON CONFLICT (org, docid, branch, t) DO NOTHING`, so a repeated or
  concurrent call is a database no-op;
- `retrieveDoc` derives the room's `lastClock` from the *newest* row, so a `0`
  row can never hide stream messages a live editor is writing;
- the history genuinely is the oldest thing in the room.

The next compact task merges that row into the room's normal state and deletes
it, like any other row — yhub needs no special case for it.

Called with the admin JWT (`aud: "yhub"`), doc-scoped, `branch=main` only (the
legacy store is branchless). Running it over the whole corpus — any 2xx means
done — is the backfill that finishes the migration.

Guarantees:

- **Idempotent, twice over.** The docid is recorded in the valkey set
  `{prefix}:migrated:v1` and skipped on later calls; and even without that, the
  `t = 0` insert is a no-op. There is no lock: concurrent calls for the same
  document all succeed and the database keeps one row.
- **Never destructive.** No existing row, stream message or attribution is
  removed, so a document's own yhub history — edits made after it was seeded —
  survives untouched alongside the imported one.
- **Nothing usable, nothing touched, nothing remembered.** A document with no
  legacy object (`versions: 0`) or with no readable version (`applied: 0`) is
  left exactly as it is and is *not* added to the set, so a later run can still
  pick it up. Both answer `200 {"migrated": false}`, so a backfill driver can
  treat every 2xx as done.
- **A corrupt version is skipped, not fatal** (counted as `skipped`, logged with
  its version id). Snapshots are decoded before they are applied, so a bad one
  can neither corrupt the accumulating document nor kill a compute worker.
  Later versions are full snapshots, so their content still arrives — only that
  one timeline entry is lost.
- **More than 500 versions**: only the newest 500 are replayed and the rest fold
  into the first replayed version, reported as `dropped`.

Response (200): `{ status, message, migrated, versions, applied, skipped,
dropped, bytes, durationMs }`. `status` is the machine-readable outcome a
backfill driver records — `ok`, `already`, `empty` (no legacy object, a
brand-new document) or `nothing` (versions exist, none readable) — all of them
done, which is why they share one 2xx. `migrated` says whether this very call
wrote the history.

Caveats:

- **`?force=true` re-runs a document that is already in the set.** Only safe
  while its clock-0 row is still there. Once compaction has folded that row
  away, a forced re-run inserts a second contentmap for ids that already carry
  one, both `insertAt` values survive the merge, and the activity timestamp for
  that content becomes whichever the unordered row scan puts last. To genuinely
  redo a document, wipe its yhub state first (rows, stream key, set member).
- **The replay runs on the server's main thread.** yhub's compute pool only
  accepts its own fixed task types, so a very long history briefly blocks the
  event loop; that is what the 500-version cap bounds.
- **`activity` and `changeset` responses are cached for ~5s** (yhub's
  `redis.cacheTtl`). A call made right after a migration can still answer with
  the pre-migration timeline; it resolves itself.
- Requires `SOFT_MIGRATION=true` (that is what configures the S3 client);
  otherwise it answers `503`.

## ⚠️ License warning (AGPL)

This directory depends on `@y/hub`, which is licensed under the
**GNU AGPL-3.0** (or a separate proprietary license from its author). Unlike
the rest of this repository (MIT), the code in this directory is loaded into
the same process as AGPL-licensed code. As a consequence:

- **Any modification to the code in this directory (in particular
  `src/server.ts` and `src/migration.ts`) must be released under an
  AGPL-compatible license** if
  you run or distribute the resulting server, including making it available to
  users over a network (AGPL section 13).
- See the [LICENSE](./LICENSE) file in this directory for details.

**The rest of La Suite Docs is not affected.** The Django backend and the
frontend never link against yhub; they communicate with it exclusively
through network requests (REST/HTTP and WebSocket). They remain under the
MIT license of the repository root.
