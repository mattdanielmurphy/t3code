import { afterEach, expect, it, vi } from "vite-plus/test";
import { openCallAudio, playCallBuffer } from "../threadVoiceAudio";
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

it("keeps a temporarily muted microphone open and still detects an ended track", async () => {
  const { track } = mockAudio();
  const controller = new AbortController();
  const disconnected = vi.fn();
  const events = new EventTarget();
  track.addEventListener.mockImplementation(events.addEventListener.bind(events));
  Object.assign(track, { muted: true });
  await openCallAudio(controller.signal, vi.fn(), disconnected);
  events.dispatchEvent(new Event("mute"));
  events.dispatchEvent(new Event("unmute"));
  expect(disconnected).not.toHaveBeenCalled();
  events.dispatchEvent(new Event("ended"));
  expect(disconnected).toHaveBeenCalledOnce();
  controller.abort();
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

it("stops the current audio buffer synchronously on interruption", async () => {
  const source = {
    start: vi.fn(),
    stop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    onended: null as (() => void) | null,
  };
  const clock = { currentTime: 10, createBufferSource: () => source };
  const context = clock as unknown as BaseAudioContext;
  const buffer = { duration: 8 } as AudioBuffer;
  const started = vi.fn();
  const controller = new AbortController();
  const playing = playCallBuffer(context, buffer, controller.signal, started);
  expect(source.start).toHaveBeenCalledOnce();
  expect(started).toHaveBeenCalledOnce();
  clock.currentTime += 2.5;
  controller.abort();
  expect(source.stop).toHaveBeenCalledOnce();
  expect(source.disconnect).toHaveBeenCalledOnce();
  await expect(playing).rejects.toThrow();
  clock.currentTime += 12;
  const resumed = playCallBuffer(context, buffer, new AbortController().signal, started);
  expect(source.start).toHaveBeenLastCalledWith(0, 2.5);
  source.onended?.();
  await resumed;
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
