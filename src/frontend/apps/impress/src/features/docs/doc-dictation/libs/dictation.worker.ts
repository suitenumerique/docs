/// <reference lib="webworker" />

/**
 * Speech recognition of the dictation: runs tinyasr (WebAssembly) out of the
 * main thread. Nothing leaves the browser, the worker only downloads the engine
 * and the models from Docs.
 *
 * API: https://github.com/dkaraush/tinyasr/blob/main/include/tinyasr.h
 */
import { DICTATION_ASSETS_PATH } from '../conf';
import {
  DictationWord,
  DictationWorkerRequest,
  DictationWorkerResponse,
} from '../types';

import { formatWords } from './formatWords';

declare const self: DedicatedWorkerGlobalScope;

interface Engine {
  memory: WebAssembly.Memory;
  tinyasr_alloc: (size: number) => number;
  tinyasr_dealloc: (pointer: number, size: number) => void;
  tinyasr_clock: () => number;
  tinyasr_load: (
    model: number,
    modelSize: number,
    vad: number,
    vadSize: number,
    error: number,
    errorSize: number,
  ) => number;
  tinyasr_free: (models: number) => void;
  tinyasr_session_new: (
    models: number,
    language: number,
    clock: number,
    beam: number,
    lowCpu: number,
    error: number,
    errorSize: number,
  ) => number;
  tinyasr_session_push: (
    session: number,
    samples: number,
    count: number,
  ) => number;
  tinyasr_session_finish: (session: number) => number;
  tinyasr_session_free: (session: number) => void;
}

type EngineEvent =
  | { type: 'commit'; words: DictationWord[] }
  | { type: 'partial'; open: DictationWord[]; tail: DictationWord[] }
  | { type: 'eou' };

const ERROR_SIZE = 512;
/** 0 is the default of the library. */
const BEAM = 0;

let engine: Engine | undefined;
let loaded: { name: string; pointer: number } | undefined;
let session = 0;

const send = (message: DictationWorkerResponse) => self.postMessage(message);

const fetchAsset = async (file: string) => {
  const response = await fetch(
    `${self.location.origin}${DICTATION_ASSETS_PATH}/${file}`,
  );
  if (!response.ok) {
    throw new Error(`${file}: HTTP ${response.status}`);
  }
  const content = new Uint8Array(await response.arrayBuffer());

  // Some servers already unpack the `.gz` files
  const isGzip = content[0] === 0x1f && content[1] === 0x8b;
  if (!isGzip) {
    return content;
  }
  const unpacked = new Blob([content])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(unpacked).arrayBuffer());
};

const loadEngine = async () => {
  // Relaxed SIMD is faster, but Safari does not have it
  let binary = await fetchAsset('tinyasr-relaxed.wasm');
  if (!WebAssembly.validate(binary)) {
    binary = await fetchAsset('tinyasr.wasm');
  }
  const { instance } = await WebAssembly.instantiate(binary, {
    env: { now: () => performance.now() / 1000 },
  });
  return instance.exports as unknown as Engine;
};

const readString = ({ memory }: Engine, pointer: number) => {
  const bytes = new Uint8Array(memory.buffer);
  return new TextDecoder().decode(
    bytes.slice(pointer, bytes.indexOf(0, pointer)),
  );
};

/** Lends a copy of the bytes to the engine for the time of the call. */
const withBytes = <T>(
  { memory, tinyasr_alloc, tinyasr_dealloc }: Engine,
  bytes: Uint8Array,
  call: (pointer: number) => T,
) => {
  const pointer = tinyasr_alloc(bytes.length);
  new Uint8Array(memory.buffer).set(bytes, pointer);
  try {
    return call(pointer);
  } finally {
    tinyasr_dealloc(pointer, bytes.length);
  }
};

/** Calls a constructor of the engine: it returns 0 and a reason on failure. */
const create = (engine: Engine, call: (error: number) => number) =>
  withBytes(engine, new Uint8Array(ERROR_SIZE), (error) => {
    const pointer = call(error);
    if (!pointer) {
      throw new Error(readString(engine, error) || 'tinyasr failed');
    }
    return pointer;
  });

const loadModel = async (engine: Engine, name: string) => {
  if (loaded?.name === name) {
    return loaded.pointer;
  }

  const [model, vad] = await Promise.all([
    fetchAsset(`${name}.tzf.gz`),
    fetchAsset('silero_vad.onnx.gz'),
  ]);
  if (loaded) {
    engine.tinyasr_free(loaded.pointer);
    loaded = undefined;
  }
  const pointer = withBytes(engine, model, (modelPointer) =>
    withBytes(engine, vad, (vadPointer) =>
      create(engine, (error) =>
        engine.tinyasr_load(
          modelPointer,
          model.length,
          vadPointer,
          vad.length,
          error,
          ERROR_SIZE,
        ),
      ),
    ),
  );
  loaded = { name, pointer };
  return pointer;
};

const sendEvents = (engine: Engine, pointer: number) => {
  const events = JSON.parse(readString(engine, pointer)) as EngineEvent[];
  const committed = events.flatMap((event) =>
    event.type === 'commit' ? event.words : [],
  );
  const partial = events.findLast((event) => event.type === 'partial');

  if (committed.length || partial) {
    send({
      type: 'text',
      committed: formatWords(committed),
      preview: partial ? formatWords([...partial.open, ...partial.tail]) : '',
    });
  }
};

const stop = () => {
  if (engine && session) {
    sendEvents(engine, engine.tinyasr_session_finish(session));
    engine.tinyasr_session_free(session);
    session = 0;
    // The engine says nothing after a silence: always clear the preview
    send({ type: 'text', committed: '', preview: '' });
  }
};

const start = async (name: string, language: string) => {
  stop();
  engine ??= await loadEngine();
  const current = engine;
  const models = await loadModel(current, name);

  session = withBytes(
    current,
    new TextEncoder().encode(`${language}\0`),
    (languagePointer) =>
      create(current, (error) =>
        current.tinyasr_session_new(
          models,
          languagePointer,
          current.tinyasr_clock(),
          BEAM,
          0,
          error,
          ERROR_SIZE,
        ),
      ),
  );
  send({ type: 'listening' });
};

const push = (samples: Float32Array<ArrayBuffer>) => {
  if (!engine || !session) {
    return;
  }
  const { tinyasr_session_push } = engine;
  sendEvents(
    engine,
    withBytes(engine, new Uint8Array(samples.buffer), (pointer) =>
      tinyasr_session_push(session, pointer, samples.length),
    ),
  );
};

const handle = (request: DictationWorkerRequest) => {
  switch (request.type) {
    case 'start':
      return start(request.model, request.language);
    case 'audio':
      return push(request.samples);
    case 'stop':
      return stop();
  }
};

/**
 * One request at a time, in order: what is said while the model loads waits
 * for it instead of being lost.
 */
let queue = Promise.resolve();

self.onmessage = ({ data }: MessageEvent<DictationWorkerRequest>) => {
  queue = queue
    .then(() => handle(data))
    .catch((error: unknown) => {
      send({ type: 'error', message: String(error) });
    });
};
