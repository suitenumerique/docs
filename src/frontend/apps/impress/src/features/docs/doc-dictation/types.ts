export type DictationStatus = 'idle' | 'loading' | 'listening';

export interface DictationWord {
  text: string;
  /** Glued to the previous word, without a space. */
  join?: boolean;
}

export type DictationWorkerRequest =
  | { type: 'start'; model: string; language: string }
  | { type: 'audio'; samples: Float32Array<ArrayBuffer> }
  | { type: 'stop' };

export type DictationWorkerResponse =
  | { type: 'listening' }
  /** `committed` is final, `preview` replaces the previous preview. */
  | { type: 'text'; committed: string; preview: string }
  | { type: 'error'; message: string };
