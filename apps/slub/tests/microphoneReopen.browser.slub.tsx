import { beforeAll, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { createBrowserPcmCapture } from "../overrides/browserPcmCapture";
import { voiceRecordings } from "../voiceRecordingStore";

const NativeAudioContext = globalThis.AudioContext;

// A fake microphone: a tone per opened stream. `stallCapture` suspends the capture's own audio
// context, so its worklet stops receiving frames while the track still reads "live". That is how
// AirPods switching from music to headset mode left the capture on 2026-12-17: the context renders
// on the AirPods' output, which the switch reconfigures, and recordings held 1–7 ms of audio.
function fakeMicrophone() {
  const tones: AudioContext[] = [];
  const captures: AudioContext[] = [];
  const streams: MediaStream[] = [];
  const getUserMedia = vi.fn(async () => {
    const context = new NativeAudioContext();
    tones.push(context);
    await context.resume();
    const tone = context.createOscillator();
    const destination = context.createMediaStreamDestination();
    tone.connect(destination);
    tone.start();
    streams.push(destination.stream);
    return destination.stream;
  });
  class CaptureAudioContext extends NativeAudioContext {
    constructor(options?: AudioContextOptions) {
      super(options);
      captures.push(this);
    }
  }
  return {
    getUserMedia,
    CaptureAudioContext,
    stallCapture: () => captures.at(-1)!.suspend(),
    endCurrent: () => streams.at(-1)!.getAudioTracks()[0]!.dispatchEvent(new Event("ended")),
    close: () => Promise.all(tones.map((context) => context.close())),
  };
}

// Audio contexts only start after a user gesture.
beforeAll(async () => {
  await userEvent.click(document.body);
});

const waitFor = async (check: () => boolean, ms = 8_000) => {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > ms) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

it("reopens a microphone that goes silent or ends mid-recording and keeps recording", async () => {
  const microphone = fakeMicrophone();
  using _media = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(microphone.getUserMedia);
  vi.stubGlobal("AudioContext", microphone.CaptureAudioContext);
  const onError = vi.fn();
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: () => "",
      onLevel: () => {},
      onDurationLimit: () => {},
      onError,
    },
    async () => ({ locale: "en", transcribe: async () => "words" }),
  );
  const controller = new AbortController();
  await capture.transcriber.prepare({ signal: controller.signal });
  const id = capture.recordingId!;
  await capture.recorder.prepareToRecordAsync();
  capture.recorder.record({ forDuration: 300 });
  const samples = () => voiceRecordings.get(id)?.samples ?? 0;
  try {
    await waitFor(() => samples() >= 8_000);

    await microphone.stallCapture();
    const stalledAt = samples();
    await waitFor(() => microphone.getUserMedia.mock.calls.length === 2);
    await waitFor(() => samples() >= stalledAt + 8_000);

    microphone.endCurrent();
    await waitFor(() => microphone.getUserMedia.mock.calls.length === 3);
    const reopenedAt = samples();
    await waitFor(() => samples() >= reopenedAt + 8_000);
    expect(onError).not.toHaveBeenCalled();
  } finally {
    await capture.recorder.stop();
    controller.abort();
    capture.updateRecording({ status: "done", lastError: null });
    await microphone.close();
    vi.unstubAllGlobals();
  }
}, 30_000);

it("says the microphone stopped when reopening never brings audio back", async () => {
  const microphone = fakeMicrophone();
  using _media = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(microphone.getUserMedia);
  // Every capture context stalls as soon as it starts.
  class StallingAudioContext extends microphone.CaptureAudioContext {
    override async resume() {
      await super.resume();
      setTimeout(() => void this.suspend(), 0);
    }
  }
  vi.stubGlobal("AudioContext", StallingAudioContext);
  const onError = vi.fn();
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: () => "",
      onLevel: () => {},
      onDurationLimit: () => {},
      onError,
    },
    async () => ({ locale: "en", transcribe: async () => "words" }),
  );
  const controller = new AbortController();
  await capture.transcriber.prepare({ signal: controller.signal });
  await capture.recorder.prepareToRecordAsync();
  capture.recorder.record({ forDuration: 300 });
  try {
    await waitFor(() => onError.mock.calls.length > 0, 15_000);
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("The microphone stopped sending audio."),
      "microphone-disconnected",
    );
    expect(microphone.getUserMedia).toHaveBeenCalledTimes(3);
  } finally {
    await capture.recorder.stop();
    controller.abort();
    capture.updateRecording({ status: "failed", lastError: "test" });
    await microphone.close();
    vi.unstubAllGlobals();
  }
}, 30_000);
