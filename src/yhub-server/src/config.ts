/**
 * Every environment variable this server reads, in one place: parsed, validated
 * and refused at import time when it cannot be trusted, so a misconfiguration is
 * a startup error naming the variable rather than a pod that looks healthy and
 * is not.
 *
 * `backend.ts`, `api.ts` and `server.ts` import their settings from here; the
 * `*_FILE` secret indirection is `env.ts`.
 */
import { secret } from './env.js';

// A numeric setting, read from the environment and refused rather than guessed
// when it is not a whole number at or above `min`: `Number()` reads a typo as
// NaN, which yhub takes as-is and turns into a worker that claims nothing or a
// stream that is never trimmed — a deployment that looks healthy and is not.
// An unset or empty variable is the default, so a kubernetes env var left blank
// behaves as if it had not been set at all.
const intEnv = (name: string, dflt: number, min = 1): number => {
  const raw = process.env[name];
  const value = raw == null || raw === '' ? dflt : Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} must be an integer >= ${min} (got "${raw}")`);
  }
  return value;
};

// The same, for a setting whose default is yhub's own: unset or blank is
// `undefined`, which leaves the key out of the yhub config altogether.
const optionalIntEnv = (name: string, min: number): number | undefined => {
  const raw = process.env[name];
  return raw == null || raw === '' ? undefined : intEnv(name, 0, min);
};

// A sampling rate, refused rather than guessed when it is not a number between
// 0 and 1: Sentry reads anything else as "drop everything" and says so nowhere.
const rateEnv = (name: string, dflt: number): number => {
  const raw = process.env[name];
  const value = raw == null || raw === '' ? dflt : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${name} must be a number between 0 and 1 (got "${raw}")`);
  }
  return value;
};

export const PORT = Number(process.env.PORT || 3002);
export const REDIS = process.env.REDIS;
export const POSTGRES = process.env.POSTGRES;
export const REDIS_PREFIX = process.env.REDIS_PREFIX || 'yhub';
// How long an update waits on the stream before a worker claims the compaction
// task it belongs to. It is the delay between an edit and its row in postgres,
// and the window over which the edits of a busy document are merged into one
// task: lowering it persists sooner and compacts more often, raising it does
// the reverse. yhub defaults to 120s, which is a long time to lose when a pod
// is killed — Docs asks for 10s.
export const TASK_DEBOUNCE_MS = intEnv('YHUB_TASK_DEBOUNCE_MS', 10000, 0);
// How long messages a worker has already persisted are kept on the stream. The
// trim stops at the older of that age and the point postgres holds, so this is
// not a durability setting — nothing unpersisted is ever trimmed. It is how
// much recent history stays replayable from redis instead of being read back
// out of postgres, paid for in memory on the redis side.
export const MIN_MESSAGE_LIFETIME_MS = intEnv(
  'YHUB_MIN_MESSAGE_LIFETIME_MS',
  60000,
  0,
);
export const COLLABORATION_BACKEND_BASE_URL =
  process.env.COLLABORATION_BACKEND_BASE_URL || 'http://app-dev:8000';
// The name of the backend's session cookie (`SESSION_COOKIE_NAME` on the
// Django side, `docs_sessionid` there too). It decides whether
// `authenticate` has to ask the backend who a caller is at all: the backend
// only ever speaks sessions through that one cookie, so a `Cookie` header
// carrying others (csrf, consent, …) but not this one can only resolve to the
// anonymous identity — the `users/me` call would answer 401 — and is answered
// anonymously without the roundtrip. Not read from the environment: a
// two-party contract, hardcoded like the audiences.
export const SESSION_COOKIE_NAME = 'docs_sessionid';
export const allowedOrigins = (
  process.env.COLLABORATION_SERVER_ORIGIN || 'http://localhost:3000'
).split(',');
export const Y_PROVIDER_API_KEY = secret(
  'Y_PROVIDER_API_KEY',
  'yprovider-api-key',
);
export const ORG = process.env.YHUB_ORG || 'docs';
// Which halves of yhub this process runs. The server accepts the websocket
// connections and serves the REST routes; the worker drains the redis stream
// into postgres. They share the two stores and nothing else — no in-process
// state, no ordering between them — so one process can run both (the default)
// or a deployment can split them and scale each on its own: the server with
// the connected editors, the worker with the write throughput.
//
// A stream is only drained by the workers that are running: a deployment of
// `server` alone keeps accepting edits and never persists them, so the two
// halves are split together or not at all.
export const ROLE = process.env.YHUB_ROLE || 'all';
if (!['all', 'server', 'worker'].includes(ROLE)) {
  throw new Error(
    `YHUB_ROLE must be one of "all", "server" or "worker" (got "${ROLE}")`,
  );
}
export const RUNS_SERVER = ROLE !== 'worker';
export const RUNS_WORKER = ROLE !== 'server';
// How many tasks one worker process claims at once. Redis hands each task to a
// single worker, so what a deployment actually runs in parallel is this times
// the number of worker processes — the two knobs are interchangeable up to the
// point where a pod runs out of memory, each task holding the document it
// merges.
export const TASK_CONCURRENCY = intEnv('YHUB_TASK_CONCURRENCY', 5, 1);
// yhub runs the heavy Yjs work (the merge of a compaction, the initial sync of
// a large document, the history) in a pool of worker threads, each a V8
// isolate with a heap of its own. Left alone, it sizes the pool from
// `os.cpus()`, which counts the node's cores and not the pod's share, spawns
// the threads as load comes and never stops them, and caps neither their heap
// nor the tasks waiting for one: a pod is then bounded by its OOM killer
// alone, and one oversized document takes the whole process down. Each of the
// three is optional: unset keeps yhub's own default.
//
// The number of threads: the compute that runs in parallel, and the number of
// heaps the container's memory limit has to hold. Compactions beyond it wait
// in the queue below, so it is also a ceiling on what YHUB_TASK_CONCURRENCY
// buys.
export const COMPUTE_THREADS = optionalIntEnv('YHUB_COMPUTE_THREADS', 1);
// How many tasks may wait for a free thread, each holding its documents in
// memory until one takes it. A task beyond it is refused: a REST call answers
// 503, a websocket's initial sync closes with 1013, a compaction fails and is
// claimed again after YHUB_TASK_DEBOUNCE_MS. On a worker the queue is already
// bounded by YHUB_TASK_CONCURRENCY; this bounds what a server's syncs pile up.
export const COMPUTE_MAX_QUEUE = optionalIntEnv('YHUB_COMPUTE_MAX_QUEUE', 0);
// The old-generation heap of each thread, in MB. A thread that outgrows it dies
// on its own and is replaced: its task fails and is retried, and the process
// and its other threads carry on. It bounds the old generation only, not the
// ArrayBuffers a thread holds (the updates it merges): the container still
// needs room above it, or it is OOM-killed all the same.
export const COMPUTE_THREAD_MAX_HEAP_MB = optionalIntEnv(
  'YHUB_COMPUTE_THREAD_MAX_HEAP_MB',
  1,
);
// NODE_OPTIONS split into arguments the way node splits it
// (`ParseNodeOptionsEnvVar`): a space separates them, double quotes group and
// are dropped, a backslash inside quotes escapes the next character. Read raw,
// a quoted `"--max-old-space-size=2048"` would hide a flag node still applies.
const nodeOptionsArgs = (value: string): string[] => {
  const args: string[] = [];
  let quoted = false;
  let startsNew = true;
  for (let i = 0; i < value.length; i++) {
    let c = value[i];
    if (c === '\\' && quoted) {
      c = value[++i] ?? '';
    } else if (c === ' ' && !quoted) {
      startsNew = true;
      continue;
    } else if (c === '"') {
      quoted = !quoted;
      continue;
    }
    if (startsNew) {
      args.push(c);
      startsNew = false;
    } else {
      args[args.length - 1] += c;
    }
  }
  return args;
};
// V8 applies `--max-old-space-size` and `--max-heap-size` to every thread of
// the process, over a thread's own limit: with either flag, the limit above
// would silently do nothing (yhub only logs a warning). Node takes them with a
// single dash too, which yhub's own check misses.
const HEAP_FLAG = /^--?max[-_](?:old[-_]space|heap)[-_]size(?:=|$)/;
if (
  COMPUTE_THREAD_MAX_HEAP_MB != null &&
  [
    ...process.execArgv,
    ...nodeOptionsArgs(process.env.NODE_OPTIONS ?? ''),
  ].some((arg) => HEAP_FLAG.test(arg))
) {
  throw new Error(
    'YHUB_COMPUTE_THREAD_MAX_HEAP_MB has no effect while node runs with ' +
      '--max-old-space-size or --max-heap-size (NODE_OPTIONS): drop the flag ' +
      'or the variable',
  );
}
// Where the blobs of a compaction go — the garbage-collected document, the one
// that keeps its history, the content map and the content ids. yhub writes the
// four of them into its own postgres; a persistence plugin takes them out of
// it, the row then holding a reference and the bytes living in the plugin's
// store. Off by default, which is postgres alone, the way Docs has been
// running.
//
// This decides where *new* blobs are written, and nothing else. The plugin
// itself is loaded whenever the bucket below is configured, on or off, because
// a row pointing at an object is unreadable without the plugin that wrote it —
// yhub reports such a version as having no content rather than as an error, so
// a deployment that has ever had this on and drops the plugin loses those
// documents silently. Keep the YHUB_S3_* settings in place for as long as the
// bucket holds anything; turning this off then stops the writing and leaves the
// reading alone. See README.md.
export const S3_PERSISTENCE = process.env.YHUB_S3_PERSISTENCE === 'true';
// Its own bucket, named apart from the backend's `AWS_S3_*` and from the legacy
// document store's `LEGACY_S3_*` (migration.ts): three buckets that may sit on
// three providers with credentials of their own, each read by the process it
// belongs to.
export const YHUB_S3_ENDPOINT_URL = process.env.YHUB_S3_ENDPOINT_URL;
export const YHUB_S3_ACCESS_KEY_ID = secret('YHUB_S3_ACCESS_KEY_ID');
export const YHUB_S3_SECRET_ACCESS_KEY = secret('YHUB_S3_SECRET_ACCESS_KEY');
export const YHUB_S3_BUCKET_NAME = process.env.YHUB_S3_BUCKET_NAME;
export const YHUB_S3_REGION_NAME = process.env.YHUB_S3_REGION_NAME;
// Segment every route is mounted under (`server.apiPrefix` below), matching the
// URL scheme Docs already routes to the collaboration server. Hardcoded like
// the audiences: the backend builds its urls with the same prefix.
export const API_PREFIX = 'collaboration';
// The identity of a caller who is not signed in. It is a userid rather than the
// absence of one on purpose: yhub refuses the websocket upgrade of a caller that
// holds the write but has no identity (401 `unauthenticated`), because
// attributions carry the userid — so without this an anonymous visitor could not
// edit a public document at all. Every anonymous edit is therefore attributed to
// one shared author; yhub's own userids are opaque strings and Docs' are UUIDs,
// so this cannot collide with a real one.
export const ANONYMOUS_USERID = 'anonymous';
// What the readiness check gives a store before reporting it unreachable. Short
// on purpose: the point of the probe is to answer, and answering "not ready"
// early is more useful than holding the connection until kubelet times out.
export const READINESS_TIMEOUT_MS = 2000;
// Requiring this audience stops a valid admin JWT that Django issued for
// another service (today: the y-converter token in converter_services.py,
// which is handed to the converter process) from being replayed against yhub.
// Hardcoded, like y-provider's Y_CONVERTER_AUDIENCE: both ends of a two-party
// contract, so an env var would only add a way to misconfigure it into a 401.
export const YHUB_AUDIENCE = 'yhub';
// lowercase only (no /i): Django serializes UUIDs lowercase, while yhub rooms
// and S3 keys are case-sensitive strings — accepting case variants would let a
// client open a parallel room for the same document (and, with soft migration,
// miss its S3 object and fork the document's lineage)
export const UUID4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// yhub's "no effective content" convention: an empty update encodes to 2 bytes,
// and anything up to 3 is read as an empty document
export const EMPTY_UPDATE_MAX_BYTES = 3;
// uws buffers the whole body before the handler sees it, so this cap does not
// bound upload memory — it bounds what a single create scans on the main
// thread and writes to the valkey stream as one message. Creates carry one
// freshly-converted snapshot (typically KBs); anything bigger belongs on the
// websocket path.
export const MAX_CREATE_BYTES = 10 * 1024 * 1024;

export const BACKEND_NOTIFY_TIMEOUT_MS = 5000;
// The calls `backendFetch` makes on the connection path (`users/me`,
// `documents/{id}/abilities`, `accesses/me`) get the same bound by default: a
// backend that hangs must read as "unavailable" (a retryable 503), never as a
// websocket upgrade stuck waiting on it. Configurable because the right value
// is relative to the backend's own latency under load: below its p99 every
// new connection fails while it is merely slow, far above it the upgrades
// pile up again. A connection chains up to three of these calls, so the worst
// case for one upgrade is three times this value.
export const BACKEND_REQUEST_TIMEOUT_MS = intEnv(
  'YHUB_BACKEND_REQUEST_TIMEOUT_MS',
  5000,
);
// How long yhub waits for `authenticate` or `authorize` before it gives up on
// the call and answers 503 (a websocket recheck closes with 1013); yhub
// defaults to 10s since 0.10.0. Our `authorize` chains two backend calls and,
// on the first open of a legacy document, its seed from S3 (10s on its own),
// so 10s would turn every slow seed into a refused connection even though each
// of those steps is bounded already. This is the backstop above them, and it
// has to be raised along with YHUB_BACKEND_REQUEST_TIMEOUT_MS.
export const AUTH_TIMEOUT_MS = intEnv('YHUB_AUTH_TIMEOUT_MS', 30000);
// The authz cache (see authz-cache.ts): how long each layer may serve what a
// previous connection read from the backend. All three default to 0 — caching
// off, the behavior yhub has always had — and a deployment turns them up once
// it has watched the backend-call rates. The abilities TTL is the one that
// trades against revocation latency, and `reset-connections` deletes those
// keys cluster-wide anyway: the TTL is only the backstop for a kick that was
// lost, not the mechanism. Identity is safe to live longest: it fails closed
// at the abilities fetch. The access date bounds history reads only, and only
// a new grant can move it.
export const IDENTITY_CACHE_TTL_MS = intEnv('YHUB_IDENTITY_CACHE_TTL_MS', 0, 0);
export const ABILITIES_CACHE_TTL_MS = intEnv(
  'YHUB_ABILITIES_CACHE_TTL_MS',
  0,
  0,
);
export const ACCESS_CACHE_TTL_MS = intEnv('YHUB_ACCESS_CACHE_TTL_MS', 0, 0);
// Audience of the tokens the backend accepts from us. It must match the one
// its CollaborationServerAuthentication requires, a token minted for anything
// else is refused there.
export const BACKEND_AUDIENCE = 'docs-backend';
export const BACKEND_TOKEN_LIFETIME_S = 60;
// Renew this long before expiry so a token never dies in flight.
export const BACKEND_TOKEN_MARGIN_MS = 10000;

// We sign the calls we make to the backend, the mirror of the admin JWT it
// signs to call us: no long-lived shared secret, only our private key here and
// its public half published on the JWKS endpoint.
// The algorithm signing the tokens exchanged with the backend, both ways: the
// JWT_ALGORITHM of the backend. The key below must be of the matching type.
export const JWT_ALGORITHM = process.env.JWT_ALGORITHM || 'RS256';
const JWT_ALGORITHMS = ['RS256', 'PS256', 'ES256', 'EdDSA', 'ML-DSA-65'];
if (!JWT_ALGORITHMS.includes(JWT_ALGORITHM)) {
  throw new Error(
    `JWT_ALGORITHM must be one of ${JWT_ALGORITHMS.join(', ')} (got "${JWT_ALGORITHM}")`,
  );
}
export const YHUB_JWT_PRIVATE_KEY = secret('YHUB_JWT_PRIVATE_KEY', '');

// Error reporting, set up by `sentry.ts` before anything else is loaded. No DSN,
// no Sentry: the SDK is not even imported.
export const SENTRY_DSN = secret('SENTRY_DSN', '');
// Left to the SDK when unset: it reports "production", and reads the release
// from what the platform exposes.
export const SENTRY_ENVIRONMENT = process.env.SENTRY_ENVIRONMENT || undefined;
export const SENTRY_RELEASE = process.env.SENTRY_RELEASE || undefined;
// Both off by default, like the backend. The websocket server is not an http
// server the SDK knows how to trace, so a trace here is the outgoing calls (the
// backend, postgres, redis) rather than a request from end to end.
export const SENTRY_TRACES_SAMPLE_RATE = rateEnv(
  'SENTRY_TRACES_SAMPLE_RATE',
  0,
);
// The share of the processes that profile their sampled traces (a profiling
// session per process since Sentry 11, no longer a draw per trace).
export const SENTRY_PROFILES_SAMPLE_RATE = rateEnv(
  'SENTRY_PROFILES_SAMPLE_RATE',
  0,
);

// Prometheus metrics, served by `metrics.ts` on a port of their own: the worker
// binds no port at all, and the routes under /collaboration/ are the ones an
// ingress publishes. Off by default.
export const PROMETHEUS_METRICS_ENABLED =
  process.env.PROMETHEUS_METRICS_ENABLED === 'true';
// The bearer token a scraper has to present, the same contract as the backend's
// /metrics. There is no running without it: an unset key would publish the
// metrics to whoever reaches the port, so it is a startup error instead.
export const PROMETHEUS_API_KEY = secret('PROMETHEUS_API_KEY', '');
if (PROMETHEUS_METRICS_ENABLED && !PROMETHEUS_API_KEY) {
  throw new Error(
    'PROMETHEUS_METRICS_ENABLED requires PROMETHEUS_API_KEY to be set',
  );
}
export const PROMETHEUS_METRICS_PORT = intEnv('PROMETHEUS_METRICS_PORT', 9464);
// Configurable so that one ingress can publish the server, the worker and the
// backend side by side on distinct exact paths, without rewriting anything.
export const PROMETHEUS_METRICS_PATH =
  process.env.PROMETHEUS_METRICS_PATH || '/metrics';
if (!PROMETHEUS_METRICS_PATH.startsWith('/')) {
  throw new Error(
    `PROMETHEUS_METRICS_PATH must start with "/" (got "${PROMETHEUS_METRICS_PATH}")`,
  );
}
