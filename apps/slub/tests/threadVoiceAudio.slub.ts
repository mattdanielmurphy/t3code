// @effect-diagnostics nodeBuiltinImport:off -- Reads only the packaged WASM for a silent, in-memory test.
import * as NodeFS from "node:fs";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openCallAudio, speakOnDevice } from "../threadVoiceAudio";
import { synthesizeReply } from "../threadVoiceSynthesis";
import { FRAME_SAMPLES } from "../threadVoice";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../web/src/speech/browserMicrophones", () => ({
  chooseRecordingMicrophone: async () => "mic",
}));
vi.mock("../../web/src/speech/requestMicrophone", () => ({ requestMicrophone: request }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mockAudio(echoCancellation = true) {
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn(),
    applyConstraints: vi.fn(),
    getSettings: () => ({ echoCancellation }),
  };
  const media = { getTracks: () => [track], getAudioTracks: () => [track] };
  request.mockResolvedValue(media);
  const port = {
    close: vi.fn(),
    postMessage: vi.fn(),
    onmessage: null as null | ((event: { data: Float32Array }) => void),
  };
  const disconnect = vi.fn();
  const close = vi.fn();
  vi.stubGlobal(
    "AudioContext",
    class {
      audioWorklet = { addModule: vi.fn() };
      createMediaStreamSource = () => ({ connect: vi.fn() });
      close = close;
      resume = vi.fn();
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = port;
      connect = vi.fn();
      disconnect = disconnect;
    },
  );
  return { track, media, port, disconnect, close };
}

it("starts only on request, stops the track and worklet on hang-up, and ignores all late frames", async () => {
  const { track, port, disconnect, close } = mockAudio();
  const controller = new AbortController();
  const receive = vi.fn();
  await openCallAudio(controller.signal, receive, vi.fn());
  expect(request).toHaveBeenCalledWith("mic", controller.signal);
  expect(port.postMessage).toHaveBeenCalledWith("start");
  const data = new Float32Array(FRAME_SAMPLES);
  port.onmessage?.({ data });
  controller.abort();
  port.onmessage?.({ data });
  expect(receive).toHaveBeenCalledTimes(1);
  for (const release of [track.stop, port.close, disconnect, close])
    expect(release).toHaveBeenCalledTimes(1);
});

it("releases late permission grants and refuses to run without echo cancellation", async () => {
  const { track, media } = mockAudio(false);
  const controller = new AbortController();
  await expect(openCallAudio(controller.signal, vi.fn(), vi.fn())).rejects.toThrow(/Echo/);
  expect(track.stop).toHaveBeenCalledOnce();
  const pending = Promise.withResolvers<typeof media>();
  request.mockReturnValueOnce(pending.promise);
  const opening = openCallAudio(controller.signal, vi.fn(), vi.fn());
  await Promise.resolve();
  controller.abort();
  pending.resolve(media);
  await expect(opening).rejects.toThrow();
  expect(track.stop).toHaveBeenCalledTimes(2);
});

it("leaves an occupied microphone alone and never prompts after consent changes", async () => {
  mockAudio();
  request.mockClear();
  await expect(
    openCallAudio(new AbortController().signal, vi.fn(), vi.fn(), () => false),
  ).rejects.toThrow(/permission/);
  expect(request).not.toHaveBeenCalled();
});

it("uses only a local system voice and stops playback synchronously on interruption", async () => {
  const remote = { lang: "en-US", localService: false, default: true };
  const local = { lang: "en-CA", localService: true };
  const synth = { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [remote, local] };
  vi.stubGlobal("window", { speechSynthesis: synth });
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(readonly text: string) {}
    },
  );
  const started = vi.fn();
  const controller = new AbortController();
  const playing = speakOnDevice("hello", controller.signal, started);
  const line = synth.speak.mock.calls[0]![0];
  expect(line.voice).toBe(local);
  line.onstart();
  expect(started).toHaveBeenCalledOnce();
  controller.abort();
  expect(synth.cancel).toHaveBeenCalledOnce();
  await expect(playing).rejects.toThrow();
  synth.getVoices = () => [remote];
  expect(await speakOnDevice("offline", new AbortController().signal, started)).toBe(false);
  expect(synth.speak).toHaveBeenCalledOnce();
});

it("synthesizes a real offline waveform in memory without connecting an audio device", async () => {
  const wasm = NodeFS.readFileSync(
    new URL("../node_modules/@echogarden/flite-wasi/flite.wasm", import.meta.url),
  );
  const module = await WebAssembly.compile(Uint8Array.from(wasm));
  const wave = await synthesizeReply(module, "The test is complete.");
  expect(new TextDecoder().decode(wave.slice(0, 4))).toBe("RIFF");
  expect(new DataView(wave).getUint32(24, true)).toBe(16_000);
  expect(new Int16Array(wave, 44).some((sample) => Math.abs(sample) > 100)).toBe(true);
});

it("delivers short call frames without a second meter stream and leaves dictation at half a second", async () => {
  class Worklet {
    port = { postMessage: vi.fn(), onmessage: (_event: { data: string }) => {} };
    process(_input: Float32Array[][]) {}
  }
  let Processor!: new (options?: { processorOptions: { callFrameSamples: number } }) => Worklet;
  vi.stubGlobal("registerProcessor", (_name: string, ctor: typeof Processor) => {
    Processor = ctor;
  });
  vi.stubGlobal("AudioWorkletProcessor", Worklet);
  vi.stubGlobal("sampleRate", 48_000);
  await import("../overrides/pcmWorklet");
  const live = new Processor({ processorOptions: { callFrameSamples: FRAME_SAMPLES } });
  const dictation = new Processor();
  for (const processor of [live, dictation]) {
    processor.port.onmessage({ data: "start" });
    processor.process([[new Float32Array(24_000).fill(0.04)]]);
  }
  expect(live.port.postMessage).toHaveBeenCalledTimes(10);
  expect(live.port.postMessage.mock.calls.every(([frame]) => frame.length === FRAME_SAMPLES)).toBe(
    true,
  );
  expect(
    dictation.port.postMessage.mock.calls
      .filter(([item]) => item instanceof Float32Array)
      .map(([frame]) => frame.length),
  ).toEqual([8000]);
});
