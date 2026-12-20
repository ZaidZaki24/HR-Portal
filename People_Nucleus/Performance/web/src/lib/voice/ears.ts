/**
 * Alex's ears in the browser (A-92, A-328): one microphone stream, heard on
 * the device only, opened when the person taps to talk.
 *
 * The speech detector (Silero VAD) says, every 32 ms, whether that was
 * speech. Only speech counts, so a fan, typing or music never keeps Alex
 * listening (the 3-second rule, `listening.ts`). There is no wake word
 * (A-328): nothing listens until a tap.
 *
 * Nothing here sends audio anywhere. The speech service gets audio through
 * its own SDK, and only while the person is being listened to.
 *
 * The model and ONNX Runtime's WebAssembly are served from /voice/runtime/
 * (copied there by scripts/copy-voice-assets.mjs).
 */

const RUNTIME = "/voice/runtime/";
/** Silero's own advice: speech above 0.5; a little higher keeps noise out. */
const SPEECH = 0.6;

export type Ears = {
  stop(): Promise<void>;
};

export type EarsOptions = {
  /** A frame of speech was heard, at this time (performance.now()). */
  onSpeech: (at: number) => void;
};

/**
 * Open the microphone and start hearing. Rejects when the person refuses
 * the microphone (the caller says so and offers typing).
 */
export async function startEars(options: EarsOptions): Promise<Ears> {
  const { MicVAD } = await import("@ricky0123/vad-web");

  const vad = await MicVAD.new({
    model: "v5",
    baseAssetPath: RUNTIME,
    onnxWASMBasePath: RUNTIME,
    positiveSpeechThreshold: SPEECH,
    negativeSpeechThreshold: SPEECH - 0.15,
    startOnLoad: true,
    ortConfig: (instance) => {
      // One thread: no cross-origin isolation is needed, and corporate
      // laptops keep their cores for the page.
      instance.env.wasm.numThreads = 1;
    },
    onFrameProcessed: (probabilities) => {
      if (probabilities.isSpeech >= SPEECH) options.onSpeech(performance.now());
    },
  });

  return {
    async stop() {
      await vad.destroy();
    },
  };
}
