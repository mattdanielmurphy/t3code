import voiceUrl from "@echogarden/flite-wasi/flite.wasm?url";
import { chooseRecordingMicrophone } from "~/speech/browserMicrophones";
import { requestMicrophone } from "~/speech/requestMicrophone";
import workletUrl from "./overrides/pcmWorklet.ts?worker&url";
import SpeechWorker from "./threadVoice.worker?worker";
import { FRAME_SAMPLES } from "./threadVoice";

function renderSpeech(module: WebAssembly.Module, text: string, signal: AbortSignal) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new SpeechWorker();
    const cleanup = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<ArrayBuffer | null>) => {
      cleanup();
      if (data) resolve(data);
      else reject(new Error("Local voice failed"));
    };
    worker.onerror = worker.onmessageerror = () => {
      cleanup();
      reject(new Error("Local voice unavailable"));
    };
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker, not a window.
      worker.postMessage({ module, text });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

// Only use an explicitly local voice. With no voices yet (or no speech service
// in this Electron build), the in-package engine also keeps the reply offline.
export async function speakOnDevice(text: string, signal: AbortSignal, started: () => void) {
  const synth = window.speechSynthesis;
  if (!synth || synth.speaking || synth.pending) return false;
  const voices = synth.getVoices().filter((v) => v.localService && /^en[-_]/i.test(v.lang));
  const voice = voices.find((v) => v.default) ?? voices[0];
  if (!voice) return false;
  return new Promise<boolean>((resolve, reject) => {
    signal.throwIfAborted();
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    let speaking = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      line.onstart = line.onend = line.onerror = null;
    };
    const abort = () => {
      cleanup();
      synth.cancel();
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      cleanup();
      synth.cancel();
      resolve(false);
    }, 1800);
    line.onstart = () => {
      clearTimeout(timer);
      speaking = true;
      started();
    };
    line.onend = () => {
      cleanup();
      resolve(speaking);
    };
    line.onerror = () => {
      cleanup();
      if (speaking) reject(new Error("Voice interrupted"));
      else resolve(false);
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      synth.speak(line);
    } catch {
      cleanup();
      resolve(false);
    }
  });
}

export async function openCallAudio(
  signal: AbortSignal,
  frame: (data: Float32Array) => void,
  disconnected: () => void,
  allowed: () => boolean = () => true,
) {
  let module: WebAssembly.Module | undefined;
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
  const release = () => {
    signal.removeEventListener("abort", release);
    node?.port.close();
    node?.disconnect();
    media.getTracks().forEach((track) => track.stop());
    void context?.close();
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    signal.throwIfAborted();
    const track = media.getAudioTracks()[0];
    if (!track || track.muted || track.readyState === "ended")
      throw new Error("Missing microphone");
    track.addEventListener("ended", disconnected, { signal });
    track.addEventListener("mute", disconnected, { signal });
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
    return async (text: string, turn: AbortSignal, started: () => void) => {
      if (await speakOnDevice(text, turn, started)) return;
      turn.throwIfAborted();
      if (!module) {
        const response = await fetch(voiceUrl, { signal: turn });
        module = await WebAssembly.compile(await response.arrayBuffer());
      }
      const wav = await renderSpeech(module, text, turn);
      turn.throwIfAborted();
      const buffer = await audio.decodeAudioData(wav);
      turn.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(audio.destination);
        const abort = () => {
          source.stop();
          source.disconnect();
          reject(turn.reason);
        };
        source.onended = () => {
          turn.removeEventListener("abort", abort);
          source.disconnect();
          resolve();
        };
        source.start();
        turn.addEventListener("abort", abort, { once: true });
        started();
      });
    };
  } catch (error) {
    if (!signal.aborted) release();
    throw error;
  }
}
