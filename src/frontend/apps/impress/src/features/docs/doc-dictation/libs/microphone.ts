import { DICTATION_SAMPLE_RATE } from '../conf';

/**
 * Opens the microphone and streams its sound, as 16 kHz mono samples.
 *
 * @param onSamples called about every 100 ms.
 * @param onEnded called when the microphone goes away (unplugged, revoked).
 * @returns a function closing the microphone.
 */
export const openMicrophone = async (
  onSamples: (samples: Float32Array<ArrayBuffer>) => void,
  onEnded: () => void,
) => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const close = () => {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  };

  try {
    await context.audioWorklet.addModule(
      new URL('./pcm.worklet.js', import.meta.url).toString(),
    );
    const node = new AudioWorkletNode(context, 'pcm', {
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { sampleRate: DICTATION_SAMPLE_RATE },
    });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) =>
      onSamples(data);
    context.createMediaStreamSource(stream).connect(node);
    stream.getAudioTracks()[0].addEventListener('ended', onEnded);
    await context.resume();
  } catch (error) {
    close();
    throw error;
  }

  return close;
};
