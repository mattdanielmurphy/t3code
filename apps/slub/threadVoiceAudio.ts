import { chooseRecordingMicrophone } from "~/speech/browserMicrophones";
import { requestMicrophone } from "~/speech/requestMicrophone";
import workletUrl from "./overrides/pcmWorklet.ts?worker&url";
import { FRAME_SAMPLES } from "./threadVoice";

export async function openCallAudio(
  signal: AbortSignal,
  frame: (data: Float32Array) => void,
  disconnected: () => void,
  allowed: () => boolean = () => true,
) {
  const id = await chooseRecordingMicrophone();
  signal.throwIfAborted();
  if (!allowed()) throw new Error("Voice permission changed");
  const media = await requestMicrophone(id, signal);
  if (signal.aborted || !allowed()) {
    media.getTracks().forEach((track) => track.stop());
    signal.throwIfAborted();
    throw new Error("Voice permission changed");
  }
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let activePlay: AbortController | null = null;
  const release = () => {
    signal.removeEventListener("abort", release);
    activePlay?.abort();
    activePlay = null;
    node?.port.close();
    node?.disconnect();
    media.getTracks().forEach((track) => track.stop());
    void context?.close();
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    signal.throwIfAborted();
    const track = media.getAudioTracks()[0];
    if (!track || track.readyState === "ended") throw new Error("Missing microphone");
    track.addEventListener("ended", disconnected, { signal });
    // A temporarily muted track can recover without reopening the microphone.
    await track.applyConstraints({ echoCancellation: true, noiseSuppression: true });
    signal.throwIfAborted();
    if (!track.getSettings().echoCancellation) throw new Error("Echo cancellation unavailable");
    const audio = new AudioContext();
    context = audio;
    await audio.audioWorklet.addModule(workletUrl);
    signal.throwIfAborted();
    node = new AudioWorkletNode(audio, "t3-pcm-capture", {
      outputChannelCount: [1],
      processorOptions: { callFrameSamples: FRAME_SAMPLES },
    });
    node.onprocessorerror = disconnected;
    node.port.onmessage = ({ data }) => {
      if (!signal.aborted && data instanceof Float32Array) frame(data);
    };
    audio.createMediaStreamSource(media).connect(node);
    node.connect(audio.destination); // the worklet only outputs silence
    await audio.resume();
    signal.throwIfAborted();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet uses a MessagePort.
    node.port.postMessage("start");
    return {
      decode: async (bytes: Uint8Array) => {
        signal.throwIfAborted();
        const decoded = await audio.decodeAudioData(new Uint8Array(bytes).buffer);
        signal.throwIfAborted();
        return decoded;
      },
      play: (buffer: AudioBuffer, turn: AbortSignal, started: () => void) => {
        signal.throwIfAborted();
        turn.throwIfAborted();
        activePlay?.abort();
        const playStop = new AbortController();
        activePlay = playStop;
        const combined = AbortSignal.any([signal, turn, playStop.signal]);
        return playCallBuffer(audio, buffer, combined, started).finally(() => {
          if (activePlay === playStop) activePlay = null;
        });
      },
    };
  } catch (error) {
    if (!signal.aborted) release();
    throw error;
  }
}

// An interrupted reply retains the decoded clip until it resumes or is discarded.
const offsets = new WeakMap<AudioBuffer, number>();

export function playCallBuffer(
  audio: BaseAudioContext,
  buffer: AudioBuffer,
  turn: AbortSignal,
  started: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    turn.throwIfAborted();
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    const offset = offsets.get(buffer) ?? 0;
    const startedAt = audio.currentTime;
    let settled = false;
    const cleanup = () => {
      turn.removeEventListener("abort", abort);
      source.onended = null;
      source.disconnect();
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      offsets.set(buffer, Math.min(buffer.duration, offset + audio.currentTime - startedAt));
      try {
        source.stop();
      } catch {
        // Already stopped or never started.
      }
      reject(turn.reason);
    };
    source.onended = () => {
      if (settled) return;
      settled = true;
      cleanup();
      offsets.delete(buffer);
      resolve();
    };
    turn.addEventListener("abort", abort, { once: true });
    try {
      source.start(0, offset);
    } catch (cause) {
      if (settled) return;
      settled = true;
      cleanup();
      const error = new Error("Unable to play call audio", { cause });
      error.name = "PlayFailed";
      reject(error);
      return;
    }
    started();
  });
}
