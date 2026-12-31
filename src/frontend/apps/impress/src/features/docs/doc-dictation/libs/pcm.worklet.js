/* global AudioWorkletProcessor, registerProcessor, sampleRate */

/** Samples per message: 100 ms at 16 kHz. */
const CHUNK_SIZE = 1600;

/**
 * Sends the microphone as 16 kHz mono chunks. The resampling is done here, as
 * Firefox refuses a microphone in an AudioContext of another sample rate: each
 * output sample is the average of the input it covers.
 */
class PcmProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ratio = sampleRate / options.processorOptions.sampleRate;
    this.sum = 0;
    this.covered = 0;
    this.chunk = new Float32Array(CHUNK_SIZE);
    this.length = 0;
  }

  process([[channel]]) {
    for (const sample of channel ?? []) {
      let left = 1;
      while (left > 1e-9) {
        const part = Math.min(left, this.ratio - this.covered);
        this.sum += sample * part;
        this.covered += part;
        left -= part;

        if (this.ratio - this.covered < 1e-9) {
          this.push(this.sum / this.ratio);
          this.sum = 0;
          this.covered = 0;
        }
      }
    }
    return true;
  }

  push(sample) {
    this.chunk[this.length++] = sample;
    if (this.length === CHUNK_SIZE) {
      this.port.postMessage(this.chunk, [this.chunk.buffer]);
      this.chunk = new Float32Array(CHUNK_SIZE);
      this.length = 0;
    }
  }
}

registerProcessor('pcm', PcmProcessor);
