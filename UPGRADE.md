# Upgrade

All instructions to upgrade this project from one release to the next will be
documented in this file. Upgrades must be run sequentially, meaning you should
not skip minor/major releases while upgrading (fix releases can be skipped).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

For most upgrades, you just need to run the django migrations with
the following command inside your docker container:

`python manage.py migrate`

(Note : in your development environment, you can `make migrate`.)

## [Unreleased]

- The Langfuse Python SDK is now v4. If using a self-hosted Langfuse v3
  server, upgrade it to at least 3.63.0 before deploying this release; v4
  servers are also supported. The SDK now filters out non-LLM OpenTelemetry
  spans by default, so review dashboards and trace trees that relied on them.
  See the [Langfuse compatibility matrix](https://langfuse.com/self-hosting/upgrade/versioning)
  and [v3-to-v4 migration guide](https://langfuse.com/docs/observability/sdk/upgrade-path/python-v3-to-v4).

- Deleted documents can now be purged for good, `PURGE_GRACE_DAYS` (7, at
  least 1) after they leave the trashbin (`TRASHBIN_CUTOFF_DAYS`, 30): the
  document and its subtree, their content on the collaboration server and the
  attachments no other document lists, unless that one is past the cutoff too,
  with every version in the media bucket. It cannot be undone. It needs the
  collaboration server of this release, which lets the backend erase a
  document: upgrade it first, as an older one refuses every erasure and each
  purge fails after its retries. With `YHUB_S3_PERSISTENCE`, the
  collaboration server deletes the objects of an erased document from its
  bucket about ten seconds after it answered, and forgets a delete that fails
  or that a restart interrupts: such an object stays there, named by nothing,
  until the collaboration server waits for those deletes.
  Nothing is purged until something runs
  `python manage.py purge_deleted_documents`, which queues one Celery task per
  document; the helm chart schedules it with
  `backend.purgeDeletedDocuments.enabled` (off by default, daily at 03:17,
  `limit` 1000 per run). The first runs work through every document deleted
  before the cutoff since the trashbin exists:
  1. Raise `PURGE_GRACE_DAYS` first if documents deleted long ago may still be
     claimed: it is the last moment to recover one by hand.
  2. Run it with `--dry-run` to count them (it lists their ids, then the
     count), and check your backups. It also lists, on its error output, the
     documents whose purge is refused: their subtree holds a document the
     soft deletion missed, still live, or one deleted later on its own and not
     past the cutoff yet; without `--limit`, it lists them all. Such a purge
     is refused, with an error log and without counting in the limit, at
     every run that reaches it (a run stops listing once it has queued its
     limit, and its report then ends with "stopped at the limit"), until that
     document reaches the cutoff or is sorted out from a Django shell, for
     each document listed:
     - To purge it along, give it the `deleted_at` of the refused document
       as its `ancestors_deleted_at`, and as its `deleted_at` too when it has
       one (a constraint keeps both equal).
     - To keep it, move it out of the subtree. A document with a `deleted_at`
       of its own stays deleted after the move, and is purged once that date
       reaches the cutoff. To keep such a document, undo its deletion before
       the move, as `restore()` does (it refuses a document out of the
       trashbin): set `deleted_at` and `ancestors_deleted_at` to null on it,
       and on the documents of its subtree whose `ancestors_deleted_at` is
       its `deleted_at`, then add 1 to the `numchild` of its parent. Without
       this step, the move lowers that `numchild` a second time, and fails
       when it is 0.

     The API cannot do either, as it hides a document under one past the
     trashbin.
  3. Schedule it with a `--limit` (`backend.purgeDeletedDocuments.limit`),
     so that the backlog is spread over several runs instead of crowding the
     Celery queue that also sends the emails and indexes the documents.

### Backend: Django 6.0

The backend now uses Django 6.0.11. This release requires Python 3.14 and
PostgreSQL 14 or later. Deploy the same image for the API and the Celery
workers. This upgrade needs no database schema changes. To roll back, check
that the database still matches the previous release and restore the Django
5.2 image for both services.

Django now sets the backend Content Security Policy instead of `django-csp`.
Keep your [existing policy variables](documentation/env.md#backend-content-security-policy).
Django exempts its technical 404 and 500 pages in Development. Production
continues to protect error responses outside the excluded paths.

## [6.2.0] - 2026-12-17

- The Helm chart can run several celery workers, with the new list
  `backend.celeryWorkers`. Each entry gives one worker Deployment, named
  `<fullname>-celery-worker-<name>`. A worker with `-Q <queue>` in its `args`
  consumes only this queue. The `DJANGO_CELERY_TASK_ROUTES` setting sends
  tasks to these queues.

  `backend.celery` and its Deployment `<fullname>-celery-worker` still work,
  but they are deprecated. The next major release removes them. To move to
  `backend.celeryWorkers` and keep tasks running during the move, do these
  steps:
  1. Add to `backend.celeryWorkers` one worker without `-Q` in its `args`:
     this worker consumes the default queue. Copy into it the `replicas`,
     `args`, `resources`, `envVars` and `envFrom` of `backend.celery`, from
     your values or from the chart. The workers take their probes from
     `backend.celeryWorkerDefaults.probes`. If you changed
     `backend.celery.probes`, copy your changes there.
  2. Optionally, add one worker for each dedicated queue, and set
     `DJANGO_CELERY_TASK_ROUTES` in `backend.envVars`.
  3. Deploy. The old worker and the new default worker consume the default
     queue together.
  4. Set `backend.celery.enabled` to `false`, and deploy again. This removes
     the Deployment `<fullname>-celery-worker`.

  For example, with a dedicated worker for the emails:

  ```yaml
  backend:
    envVars:
      DJANGO_CELERY_TASK_ROUTES: "{'core.tasks.mail.*': {'queue': 'mail'}}"
    celery:
      enabled: false # step 4 only
    celeryWorkers:
      - name: default
        replicas: 1
        args: ["celery", "-A", "impress.celery_app", "worker", "-l", "INFO", "-n", "impress@%h"]
      - name: mail
        replicas: 1
        args: ["celery", "-A", "impress.celery_app", "worker", "-l", "INFO", "-Q", "mail", "-n", "impress@%h"]
  ```
- The Helm chart can route the backend paths through an nginx proxy,
  `backendProxy`, so that the chart works with any ingress controller. The
  ingress controller sends `/api`, `/external_api`, `/admin`, `/static`,
  `/media` and the redirects to the proxy, through the new Ingress
  `backendProxy.ingress`, which needs no annotation of a specific controller.
  The frontend, yhub and PostHog ingresses do not change.

  These values are deprecated, because they need ingress-nginx annotations.
  The next major release removes them:
  - the `/api` and `/external_api` paths of `ingress`. `ingress` itself stays,
    for the frontend
  - `ingressAdmin`, replaced by `backendProxy.locations.admin`
  - `ingressMedia`, replaced by `backendProxy.locations.media`
  - `ingressRedirects`, replaced by `backendProxy.redirects`

  The proxy sends the request headers to the backend as it gets them from the
  ingress controller, `X-Forwarded-For` and `X-Forwarded-Proto` included. Do
  not change `NUM_PROXIES`.

  To move to the proxy without downtime, do these steps:
  1. Set `backendProxy.enabled: true` and configure the media location (see
     "With the backend proxy of the Helm chart" in `documentation/s3.md`).
     Deploy. The proxy starts, and the old ingresses still serve the traffic.
  2. Check that the proxy pods are ready.
  3. Set `backendProxy.ingress.enabled: true` and give it the host, the
     additional hosts, the class, the TLS settings and the annotations of
     `ingress`. Set
     `ingressAdmin.enabled`, `ingressMedia.enabled` and
     `ingressRedirects.enabled` to `false`: the chart refuses them with the
     new Ingress. Deploy. `ingress` keeps only `/` for the frontend.

  Each ingress-nginx annotation of the old ingresses has a replacement:

  | Annotation | Replacement |
  |---|---|
  | `proxy-body-size` | `backendProxy.clientMaxBodySize` (20m by default), and the setting of your controller in `backendProxy.ingress.annotations` |
  | `whitelist-source-range` on `ingress`, `cert-manager.io/*` | `backendProxy.ingress.annotations`: they configure the controller and its certificate. An annotation there applies to every backend path |
  | `whitelist-source-range` on `ingressAdmin` only | a rule in `backendProxy.locations.admin.snippet`. nginx sees the controller as the client: trust its address first, for example `set_real_ip_from 10.0.0.0/8; real_ip_header X-Forwarded-For; allow 203.0.113.0/24; deny all;` |
  | `proxy-read-timeout`, `proxy-send-timeout`, `proxy-connect-timeout`, `proxy-buffer-size` | `backendProxy.serverSnippet` or `backendProxy.locations.<name>.snippet` (`proxy_read_timeout 300s;`). The annotation on `backendProxy.ingress` sets only the hop from the controller to the proxy |
  | `upstream-vhost` on `ingress` | `backendProxy.hostHeader` |
  | `auth-url`, `auth-response-headers` on `ingressMedia` | built into `backendProxy.locations.media`, which calls the backend in the cluster |
  | `rewrite-target` on `ingressMedia` | `backendProxy.locations.media.bucket` |
  | `backend-protocol: HTTPS` on `ingressMedia` | `backendProxy.locations.media.scheme: https`. The proxy also checks the certificate |
  | `upstream-vhost` on `ingressMedia` | `backendProxy.locations.media.host`, if it is not `serviceMedia.host` |
  | `configuration-snippet` | `backendProxy.locations.<name>.snippet`. The media location always sends the `Content-Security-Policy` of the old default |
  | `auth-url`, `auth-signin` on `ingressAdmin` (for example oauth2-proxy) | `backendProxy.locations.admin.snippet` and `backendProxy.extraLocations` |
  | `permanent-redirect` of `ingressRedirects.rules` | `backendProxy.redirects`, with the same `from`, `to` and `code`. A redirect applies to every host of `backendProxy.ingress`: a redirect on a host of its own (`host` of a rule) needs a location in `backendProxy.extraLocations` with a test on `$host` |
- The Helm chart no longer has `ingressMetrics`. The chart refuses
  `ingressMetrics.enabled: true`. For a Prometheus inside the cluster, use
  `serviceMonitor` or `podMonitor`: they scrape each pod. For a Prometheus
  outside of the cluster, publish the metrics with a location of the backend
  proxy (see "A Prometheus outside of the cluster" in
  `documentation/metrics.md`). The metrics are then on the host of the
  application, not on a host of their own.
- To move from ProConnect to accounts, `python manage.py migrate_users_to_accounts`
  replaces the ProConnect subs of the users by accounts subs (django-lasuite,
  settings `OIDC_OP_USERS_IMPORT_ENDPOINT` and `OIDC_OP_URL`). Docs leaves out
  the inactive users, and merges each user whose accounts sub is already held by
  another user, as the "Merge into another user" admin action does but without
  emailing the person: into that holder when it is active, which keeps the sub;
  otherwise the inactive holder is merged into the user, which takes the sub.
  The users logged as `email_conflict` need nothing: their first login through
  accounts finds them by email (`OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION`)
  and stores their accounts sub. Run it as follows:
  1. `--dry-run` first, and read the warnings and the counts.
  2. In the admin, merge the active users sharing an email (duplicate email
     filter): a dry run cannot see that the second one will be an
     `email_conflict` once accounts created the first one.
  3. Run it without `--dry-run`, then again: a second run must only report the
     email conflicts.
- The frontend container can send a Content-Security-Policy with the pages:
  set `FRONTEND_CSP_POLICY` from the base policy of
  [the frontend container variables](documentation/env.md#impress-frontend-container)
  with the hosts of your instance (in `frontend.envVars` with the helm chart).
  It is sent report-only first: check the browser console for violations,
  then enforce it with `FRONTEND_CSP_MODE=enforce` (quote `"off"` in YAML).
  The image now renders its nginx configuration into `/tmp` at startup, from
  `/docker-entrypoint.sh`: keep it when you override the entrypoint or the
  command of the container, and keep `/tmp` writable.

- The backend now sends its PostHog events under the user id, as the frontend
  does, instead of the email. Once deployed, run
  `python manage.py posthog_alias_emails` (`--dry-run` to count the users
  first) to merge the PostHog person keyed by the email of each user into the
  one keyed by their id; run it again if it reports aliases it could not send.
  PostHog only reports a refused merge as an ingestion warning: check them,
  and that the `doc_created` events of a user now show on the person holding
  their `$pageview`. PostHog insights filtering backend events on an email
  `distinct_id` must filter on the `email` person property instead.

## [6.1.1] - 2026-11-24

- The Celery worker container is no longer probed with `celery inspect ping`.
  The worker touches a heartbeat file from its event loop and creates a ready
  file once it consumes from the broker: the helm chart checks the first with
  its liveness probe and the second with a new startup probe, and drops the
  readiness probe. Both files live in `/tmp` by default
  (`WORKER_HEARTBEAT_FILE`, `WORKER_READY_FILE`): with a read-only root
  filesystem mount an `emptyDir` there, and if you move them, change the
  probe commands (`backend.celery.probes`) accordingly. A probe overridden in
  your own values keeps working, as the worker still answers `inspect ping`.
  The other way round, an older worker image (`backend.image.tag` pinned)
  writes neither file, so the kubelet restarts it in a loop: upgrade the image
  with the chart, or set `backend.celery.probes.startup` to `null` and
  `backend.celery.probes.liveness` back to the `inspect ping` probe of the
  previous chart version.
- The migration `0037_normalize_stored_emails` strips the emails of users and
  invitations and lowercases their ASCII letters, so that they are matched
  exactly. It keeps only the most recent invitation of a document per email
  and cannot restore the original case when reverted. Accounts whose emails
  only differed by case are kept and now share an email: list them with the
  "duplicate email" filter of the users admin, then merge or deactivate them
  from there.
- `GET /api/v1.0/config/` is no longer throttled, so
  `API_CONFIG_THROTTLE_RATE` is no longer read: you can remove it from your
  environment. Its answer now carries `Cache-Control: public, max-age=300`
  (`API_CONFIG_CACHE_MAX_AGE`), so a change of the configuration can take up
  to 5 minutes to reach a browser.
- **Set `NUM_PROXIES` in every environment before deploying this release.**
  It is the number of reverse proxies in front of the backend (ingress, load
  balancer...). It has no default and the Helm chart does not set it, as it
  differs per deployment. The throttles then key anonymous requests on the
  client address the proxies append to `X-Forwarded-For`. Left unset, the
  whole header is used as before, and a client can vary it to escape its
  limit.
- Anonymous visitors get a `docs_anonymous_id` cookie (signed, HttpOnly,
  Secure, SameSite=Lax, kept for the browser session) holding a random id,
  which the throttles use instead of their IP address. It is only set on API
  responses to anonymous visitors that do not have it yet. The backend
  refuses it `ANONYMOUS_ID_COOKIE_MAX_AGE` seconds after it was signed (24
  hours by default) and issues a new one. As a client can drop the cookie to
  get a new id, an IP address is also limited, in anonymous requests, to
  `API_ANONYMOUS_ADDRESS_THROTTLE_FACTOR` times the rate of each endpoint (10
  by default, at least 1). This ceiling relies on the client address: until
  `NUM_PROXIES` is set, it has no effect on a client that varies
  `X-Forwarded-For`.

## [6.1.0] - 2026-11-12

- The collaboration server reads the abilities of a caller from the new
  `GET /api/v1.0/documents/{id}/abilities/` endpoint instead of
  `GET /api/v1.0/documents/{id}/`. A backend without that endpoint answers
  404, which the collaboration server reads as a refusal: upgrade the backend
  before the collaboration server. The `route` label of
  `yhub_backend_request_duration_seconds` and `yhub_backend_requests_inflight`
  names this call `abilities` instead of `document`: rename it in your
  dashboards and alerts.
- The backend no longer depends on `easy-thumbnails`, nor on Pillow, which
  came with it: nothing used them anymore. No migration drops the tables of
  `easy-thumbnails`, they stay in the database and the backend reads none of
  them: `easy_thumbnails_source`, `easy_thumbnails_thumbnail` and
  `easy_thumbnails_thumbnaildimensions`. They are empty: nothing ever
  created a thumbnail. Keep them or drop them; to drop them, along with
  their entries in `django_migrations`:

  ```sql
  DROP TABLE easy_thumbnails_thumbnaildimensions, easy_thumbnails_thumbnail,
    easy_thumbnails_source;
  DELETE FROM django_migrations WHERE app = 'easy_thumbnails';
  ```
- The image of the collaboration server (`lasuite/impress-yhub`) is now based
  on a distroless image: it has no shell (`/bin/sh`), no `yarn` and no
  entrypoint script. A command you override (`yhub.command`, `yhub.args`,
  `yhub.initDb.command` in the helm chart) must call `node` directly, which is
  on the `PATH`. The `init-db` job of the chart now runs
  `node dist/init-db.js`, which retries the schema script like the shell loop
  did and reads the same `yhub.initDb.retries` and
  `yhub.initDb.retryDelaySeconds`. With docker compose, the schema step is now
  `docker compose run --rm yhub node dist/init-db.js --attempts=1`:
  `yarn init-db` fails with `exec: "yarn": executable file not found in
  $PATH`. The new chart needs the new image and the other way round: upgrade
  the chart and `yhub.image.tag` together, or the job fails on a missing
  `dist/init-db.js` or a missing `/bin/sh`.

## [v6.0.2] - 2026-10-21

- ⚠️ **The collaboration server moves to `@y/hub` 0.10.1: run its schema
  script again before starting it.** It adds the `yhub_ydoc_versions_v1`
  table, without which every hard deletion of a document fails, and two
  indexes. The helm chart's `init-db` job does it on sync (`yhub.initDb`); with
  docker compose, `docker compose run --rm yhub yarn init-db` (`node
  dist/init-db.js` once the image is distroless, see above). Each index build
  holds a SHARE lock on its table, which pauses compaction for a few seconds
  per million rows: run it in a quiet moment.
- Redis 6.2 or later (or Valkey) is now required by the collaboration server.
- Roll its workers before its servers when they are deployed apart
  (`yhub.worker.enabled`). The other order is harmless: a stale entry in a
  Redis index until the document's next write.
- yhub now gives up on an authentication that takes longer than
  `YHUB_AUTH_TIMEOUT_MS` (default 30000) and asks the caller to retry. Raise it
  along with `YHUB_BACKEND_REQUEST_TIMEOUT_MS`.
- Actions of the resource server endpoints are now denied unless they are
  explicitly listed in the `actions` of the matching `EXTERNAL_API` setting.
  They used to be open when their view declared `permission_classes` at the
  action level, `favorite_list` and `duplicate` on documents and
  `onboarding_done` on users (the `/onboarding-done/` URL), regardless of
  their configuration. Service providers must ask the instance to add these
  actions to its configuration. Requests to unconfigured actions now return
  `403`.

## [6.0.0] - 2026-10-05

⚠️ This release replaces the collaboration server. The content of a document
does not live in the object storage anymore, it lives in that server, and the
`y-provider` that used to serve the websocket does not serve it. There is a new
service to deploy, a database to create for it, and the existing documents have
to be handed over to it: an instance that upgrades without doing so opens every
one of its documents **empty**. The entries below start with the steps of that
upgrade, in the order they are done, and end with the API changes.

- ⚠️ **A new service to deploy: the collaboration server**
  (`lasuite/impress-yhub`, listening on `3002`), which replaces the
  `y-provider` on everything under `/collaboration/`. It keeps the live state
  of the documents in Redis/Valkey and persists them to a PostgreSQL database
  of its own, so it needs both and there is nothing to default them to:

  ```yaml
  REDIS: redis://{redis-host}:6379/0
  POSTGRES: postgres://{user}:{password}@{postgres-host}:5432/yhub
  ```

  The PostgreSQL connection is not encrypted unless the url asks for it: append
  `?sslmode=require` (or `verify-full`) to `POSTGRES` for a server that only
  accepts TLS, see "Database schema" in `src/yhub-server/README.md`.

  It also needs `COLLABORATION_BACKEND_BASE_URL`, the backend it asks about
  users and document access rights, and `COLLABORATION_SERVER_ORIGIN`, the
  origins allowed to open a websocket — the two the `y-provider` already had.
  Give it `Y_PROVIDER_API_KEY` as well, with the same value as the backend's:
  it is the header that exempts the collaboration server from the API
  throttling, and it calls the backend once per connection.

  `REDIS_PREFIX` (default `yhub`) namespaces its keys when the Redis instance
  is shared with something else, and `YHUB_ORG` (default `docs`) names the
  organization the documents live under — the backend and the server must
  agree on it, a room of any other organization is refused. In the helm chart
  everything is under the `yhub` values key, enabled by default, and
  `yhub.worker.enabled` splits it into a server deployment and a worker
  deployment that scale on their own. `src/yhub-server/README.md` documents the
  rest of what it reads.

- ⚠️ **Its schema is not created when it starts.** The server never runs DDL:
  run the script it ships, `yarn init-db` (`node
  node_modules/@y/hub/bin/init-db.js` in the image; `node dist/init-db.js`
  once the image is distroless, see above), once before starting it
  and again after every upgrade that adds a table. It creates the database when
  it is missing, and it is idempotent, so re-running it is always safe. The
  helm chart runs it as a job (`yhub.initDb`, on by default), next to the
  backend migrate job and retrying while the PostgreSQL server does not answer
  — nothing in the chart creates that server. Until it has run, every document
  read fails with a `relation "..." does not exist` error.

- ⚠️ **The existing documents have to be migrated into it.** Until now the
  content of a document was a file in the media bucket, at key
  `{document-id}/file`; the collaboration server starts out knowing none of
  them, and the frontend no longer seeds content of its own. Two steps, in this
  order:

  1. Turn `SOFT_MIGRATION=true` on the collaboration server **before letting
     anyone in**, and point it at the media bucket:
     `LEGACY_S3_ENDPOINT_URL` (no path), `LEGACY_S3_ACCESS_KEY_ID`,
     `LEGACY_S3_SECRET_ACCESS_KEY` (both with a `_FILE` variant),
     `LEGACY_S3_BUCKET_NAME` (defaults to `impress-media-storage`, the
     development name — production has to set it), and optionally
     `LEGACY_S3_REGION_NAME` and `LEGACY_S3_SIGNATURE_VERSION` (`s3v4` by
     default, `v4` for the providers wanting the other one; SigV2 is not
     available). Read-only, bucket-scoped credentials are enough, and on AWS
     they need `s3:ListBucket` beside `s3:GetObject` — without it a
     brand-new document reads as `403` instead of `404` and fails to open. A
     document is then seeded from its legacy snapshot the first time someone
     opens it. These are **not** the backend's `AWS_S3_*` settings: nothing
     here reads them, so a pod carrying both migrates out of the bucket named
     here and no other.
  2. Then backfill the corpus, which the lazy seeding never finishes on its own
     — a document nobody opens stays in S3 forever. `python manage.py
     migrate_documents` hands every document to the collaboration server, which
     replays its **full** S3 version history rather than its last snapshot,
     so the history the editor shows reaches back to the document's first save
     instead of beginning the day it reached the collaboration server. It is
     bounded (`--concurrency`, `--rate`, `--limit`, `--created-before`),
     resumable and safe to re-run: what became of every document is recorded in
     the new `impress_document_migration` table, a document the server refused
     is left for a later `--retry-failed` run, and `--document-id` hands over a
     single one. `--dry-run` counts what a run would do.

  `SOFT_MIGRATION` may only be turned off once that backfill has covered the
  corpus. Turning it off earlier loses nothing — what is migrated stays
  migrated — but an unmigrated document then opens as an *empty* room over
  content that is alive in S3.

  The media bucket itself is not going anywhere: the attachments of the
  documents live in it, under `{document-id}/attachments/`, and the backend
  goes on uploading them, signing urls for them and scanning them through the
  S3 API. What this upgrade adds to it is temporary, and has to be kept either
  way: the legacy `{document-id}/file` objects **and their versions**. Django
  has let go of that key — it neither reads nor writes it anymore, and the
  endpoints that used to serve its versions are removed below — but the two
  steps above are what read it now, the lazy seed taking its newest version and
  the backfill replaying every one of them. They are the whole record of what
  the documents were before the collaboration server, so leave the bucket
  versioned and those objects in place until the backfill has covered the
  corpus; there is no way back from deleting them.

- ⚠️ **The websocket url changed**, and so does what `/collaboration/` is
  routed to. The room is appended by the client, and the last segment of the
  base url is `YHUB_ORG`:

  ```yaml
  COLLABORATION_WS_URL: wss://{yourdocsdomain.tld}/collaboration/ws/v1/docs
  ```

  Both `/collaboration/` ingresses now point at the collaboration server. In
  the chart, `ingressCollaborationApi.path` (a single path) becomes
  `ingressCollaborationApi.paths` (a list, one ingress rule each), defaulting
  to `/collaboration/ydoc/`, `/collaboration/activity/`,
  `/collaboration/changeset/`, `/collaboration/rollback/` and
  `/collaboration/jwks/`. What is not listed stays in-cluster, which is how
  `prune`, `create-ydoc`, `reset-connections`, `migrate`, `restore-ydoc` and
  `reset-ydoc` are kept unreachable: they are backend-internal or granted to
  nobody, and publishing them would put document deletion and the legacy
  migration one request away from the internet. If you route `/collaboration/`
  by hand, publish the websocket, the browser-facing document routes (`ydoc`,
  `activity`, `changeset`, `rollback`) and `jwks`, and keep those six
  in-cluster.

  The `nginx.ingress.kubernetes.io/upstream-hash-by: $arg_room` annotation is
  dropped from the websocket ingress, and should be dropped from yours: the
  replicas exchange updates through Redis, so a room no longer needs a sticky
  upstream, and the new urls carry no `room` query argument — hashing on it
  would pin every connection to a single pod.

- ⚠️ **The backend has to reach the collaboration server.**
  `YHUB_API_BASE_URL` is now required — creating a document, duplicating one,
  `formatted-content`, the search indexation and the deletions all go through
  it, and it is also where the backend reads the JWKS verifying the calls it
  receives:

  ```yaml
  YHUB_API_BASE_URL: http://{yhub-service}:443
  ```

  Prefer the internal service url, the routes the backend calls are not meant
  to be reachable from the outside. `YHUB_API_TIMEOUT` (30 seconds) and
  `YHUB_MIGRATION_TIMEOUT` (600 seconds, the replay of one document's whole
  history) bound those calls.

  `COLLABORATION_API_URL` is not read by the application anymore — it
  configured the safeguard removed below — and only the integration test suite
  still looks at it.

- ⚠️ **The backend needs an RSA private key of its own**: `JWT_PRIVATE_KEY`, or
  a file `JWT_PRIVATE_KEY_FILE` points at, which is easier since a PEM does not
  fit well in an environment variable:

  ```bash
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out private.pem
  ```

  It signs the short-lived tokens the backend presents to the collaboration
  server and to the conversion service, which verify them against the public
  half it publishes on `/api/v1.0/jwks` — so no secret is shared with either,
  and each token carries an `aud` claim naming the service it was issued for,
  so one cannot be replayed against the other. Without the key the backend
  cannot call either service at all. `JWT_TOKEN_LIFETIME` (3600 seconds) is
  both the `exp` horizon and how long an issued token is cached.

  The `y-provider` verifies the same way and only needs to reach the backend
  for it: `COLLABORATION_BACKEND_BASE_URL`, from which it derives
  `{base}/api/v1.0/jwks`. In a development environment, `make generate-secret-keys`
  creates the key in `data/jwt/`; on a cluster, `jwtKeys.enabled` makes the
  chart generate both keys in a secret the services mount read-only.

- ⚠️ The collaboration server now calls the backend on its own, to declare that
  a document was edited, and signs those calls: **it needs an RSA private key
  of its own**, which it had not before. Generate one and give it to the
  collaboration server in `YHUB_JWT_PRIVATE_KEY`, or in a file
  `YHUB_JWT_PRIVATE_KEY_FILE` points at:

  ```bash
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out yhub-private.pem
  ```

  There is nothing to configure on the backend side: it reads the public half
  from the JWKS the collaboration server publishes on `/collaboration/jwks/v1`,
  which it fetches over `YHUB_API_BASE_URL` — so the two only need to reach
  each other, and this key can be rolled without the backend being touched.
  Do not share the backend key (`JWT_PRIVATE_KEY`) with it: each service signs
  with a key of its own.

  Without this key the collaboration server keeps serving documents, and warns
  at startup that it will not notify the backend: the `updated_at` of a document
  then stops following the edits made in the editor, and the lists ordered by it
  drift out of date. In a development environment,
  `make generate-secret-keys` creates the key in `data/jwt/`.

- ⚠️ **`COLLABORATION_SERVER_SECRET` is gone**, on both sides: remove it from
  the backend and from the collaboration server, which authenticate each other
  with the signed tokens above. The safeguard it served — "while someone is
  connected to the websocket, the users who are not are read-only" — is gone
  with it, and the question it answered no longer arises: the content is saved
  through the websocket only, so an editor that cannot open one saves nothing
  instead of overwriting what the others wrote. Consequently
  `COLLABORATION_WS_NOT_CONNECTED_READ_ONLY` (and its misspelled
  `COLLABORATION_WS_NOT_CONNECTED_READY_ONLY` alias) and
  `NO_WEBSOCKET_CACHE_TIMEOUT` are no longer read, the write-only `websocket`
  field disappears from `PATCH /api/v1.0/documents/{document_id}/`, and
  `/api/v1.0/documents/{document_id}/can-edit/` is removed along with the
  `can_edit` ability in the document payload. The `get-connections` API of the
  `y-provider` is dropped for good with them, its only consumer was that
  mechanism.

- ⚠️ **The `y-provider` is the conversion service and nothing else** — its
  published image no longer serves `/collaboration/ws/`. In the chart,
  `yProvider.converter`, its deployment and its service are dropped: the
  `yProvider` release *is* the converter, so a deployment that had
  `yProvider.converter.enabled: true` loses the `-converter` suffix on the url
  the backend calls, and `yProvider.converter.*` values are now ignored, their
  `yProvider.*` counterparts taking over:

  ```yaml
  # before
  Y_PROVIDER_API_BASE_URL: http://impress-docs-y-provider-converter:443/api/
  # now
  Y_PROVIDER_API_BASE_URL: http://impress-docs-y-provider:443/api/
  ```

- The collaboration server can store the document blobs in a bucket instead of
  its own PostgreSQL database (`YHUB_S3_PERSISTENCE=true`, plus the
  `YHUB_S3_*` settings). It is off by default and nothing about this upgrade
  needs it. Read the "Document storage" section of `src/yhub-server/README.md`
  before enabling it: the `YHUB_S3_*` settings attach the bucket whether or not
  the toggle is on and have to stay in place for as long as it holds anything,
  and it is a third bucket, not the backend's `AWS_S3_*` nor the legacy one the
  migration reads.

- The collaboration server reports its errors to Sentry when `SENTRY_DSN` is
  set, like the backend and the `y-provider` do (`SENTRY_ENVIRONMENT`,
  `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE` and
  `SENTRY_PROFILES_SAMPLE_RATE` alongside, all optional). Unset, nothing is
  reported and the SDK is not loaded.

- The endpoint `/api/v1.0/documents/{document_id}/content/`, added in 5.0.0, is
  removed, both its `GET` and its `PATCH`. The content of a document is now
  saved and served by the collaboration server, the editor exchanging it over
  the websocket, so nothing reads or writes it through the API anymore. If you
  integrate with Docs, stop calling this endpoint: the `content_patch` and
  `content_retrieve` abilities disappear from the document payload along with
  it. `/api/v1.0/documents/{document_id}/formatted-content/` is not affected.
  The `CONTENT_METADATA_CACHE_TIMEOUT` setting only tuned the cache of the
  removed `GET` and is no longer read, you can drop it from your configuration.
- The endpoints `GET /api/v1.0/documents/{document_id}/versions/` and `GET,
  DELETE /api/v1.0/documents/{document_id}/versions/{version_id}/` are removed.
  They listed and served the S3 object versions of `{document_id}/file`, the
  key the content of a document used to be stored under; nothing has written it
  since the content moved to the collaboration server, so what they listed was
  frozen at each document's migration date. The editor reads the history from
  the collaboration server instead. If you integrate with Docs, stop calling
  them: the `versions_retrieve` and `versions_destroy` abilities disappear from
  the document payload along with them, and the `DOCUMENT_VERSIONS_PAGE_SIZE`
  setting is no longer read, you can drop it from your configuration.

  The `versions_list` ability stays, and keeps its meaning — may this user see
  this document's history. It is a gate now rather than the permission for an
  endpoint of ours: the frontend hides the history menu without it, and the
  collaboration server reads it to decide whether to ask this backend when the
  caller's access began, which is where the history it serves starts.
- The JWKS of the resource server moved from `/api/{version}/jwks` to
  `/external_api/{version}/jwks`, alongside the rest of the resource server
  endpoints. `/api/{version}/jwks` now publishes the public key validating the
  tokens Docs issues to call external services. If you enabled the resource
  server (`OIDC_RESOURCE_SERVER_ENABLED`), update the JWKS URI declared to your
  OIDC provider accordingly.

## [5.0.0] - 2026-04-30

We made several changes around document content management leading to several breaking changes in the API.

- The endpoint `/api/v1.0/documents/{document_id}/content/` has been renamed in `/api/v1.0/documents/{document_id}/formatted-content/`
- There is no more `content` attribute in the response of `/api/v1.0/documents/{document_id}/`, two new endpoints have been added to retrieve or update the document content.
- A new `GET /api/v1.0/documents/{document_id}/content/` endpoint has been implemented to fetch the document content ; this endpoint streams the whole content with a `text/plain` content-type response.
- A new `PATCH /api/v1.0/documents/{document_id}/content/` endpoint has been added to update the document content ; expected payload is:
```json
{
  "content": "document content in base64",
}
```

Other changes:

- The deprecated endpoint `/api/v1.0/documents/<document_id>/descendants` is removed. The search endpoint should be used instead.
- Upgrade docspec dependency to version >= 3.0.0
  The docspec service has changed since version 3.0.0, we ware now compatible with this version and not with version 2.x.x anymore
- It is now possible to use the Mistral SDK instead of the OpenAI for the AI features. If your provider is compatible with the mistral API, we encourage you to use it.
- `AI_API_KEY` settings is renamed in `OPENAI_SDK_API_KEY` and is only used to congiure the OpenAi sdk
- `AI_BASE_URL` settings is renamed in `OPENAI_SDK_BASE_URL` and is only used to congiure the OpenAi sdk

## [4.6.0] - 2026-02-27

- ⚠️ Some setup have changed to offer a bigger flexibility and consistency, overriding the favicon and logo are now from the theme configuration.
https://github.com/suitenumerique/docs/blob/f24b047a7cc146411412bf759b5b5248a45c3d99/src/backend/impress/configuration/theme/default.json#L129-L161


## [4.0.0] - 2025-11-26

- ⚠️ We updated `@gouvfr-lasuite/ui-kit` to `0.18.0`, so if you are customizing Docs with a css layer or with a custom template, you need to update your customization to follow the new design system structure.  
More information about the changes in the design system can be found here:
  - https://suitenumerique.github.io/cunningham/storybook/?path=/docs/migrating-from-v3-to-v4--docs
  - https://github.com/suitenumerique/docs/pull/1605
  - https://github.com/suitenumerique/docs/blob/main/documentation/customization.md

- If you were using the `THEME_CUSTOMIZATION_FILE_PATH` and have overridden the header logo, you need to update your customization file to follow the new structure of the header, it is now: 
  ```json
  {
    ...,
    "header": {
      "icon": {
        "src": "your_logo_src",
        "width": "your_logo_width",
        "height": "your_logo_height"
      }
    }
  }
  ```


## [3.3.0] - 2025-05-22

⚠️ For some advanced features (ex: Export as PDF) Docs relies on XL packages from BlockNote. These are licenced under AGPL-3.0 and are not MIT compatible. You can perfectly use Docs without these packages by setting the environment variable `PUBLISH_AS_MIT` to true. That way you'll build an image of the application without the features that are not MIT compatible. Read the [environment variables documentation](documentation/env.md) for more information.

The footer is now configurable from a customization file. To override the default one, you can
use the `THEME_CUSTOMIZATION_FILE_PATH` environment variable to point to your customization file.
The customization file must be a JSON file and must follow the rules described in the
[theming documentation](documentation/customization.md).

## [3.0.0] - 2025-03-28

We are not using the nginx auth request anymore to access the collaboration server (`yProvider`)
The authentication is now managed directly from the yProvider server. 
You must remove the annotation `nginx.ingress.kubernetes.io/auth-url` from the `ingressCollaborationWS`.

This means as well that the yProvider server must be able to access the Django server.
To do so, you must set the `COLLABORATION_BACKEND_BASE_URL` environment variable to the `yProvider`
service.

## [2.2.0] - 2025-02-10

- AI features are now limited to users who are authenticated. Before this release, even anonymous
  users who gained editor access on a document with link reach used to get AI feature.
  If you want anonymous users to keep access on AI features, you must now define the
  `AI_ALLOW_REACH_FROM` setting to "public".
