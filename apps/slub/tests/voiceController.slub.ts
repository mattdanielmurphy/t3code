import { beforeEach, expect, it, vi } from "vite-plus/test";
import {
  VoiceInputController,
  resetVoiceInputGlobalsForTests,
  type VoiceInputControllerDependencies,
  resolveTranscriptCommit,
} from "../../../packages/client-runtime/src/voice-input/controller";
import {
  VoiceTranscriptionError,
  type PreparedVoiceTranscription,
} from "@t3tools/client-runtime/voice-input";

beforeEach(() => resetVoiceInputGlobalsForTests());

function harness(
  prepared: PreparedVoiceTranscription,
  overrides: Partial<VoiceInputControllerDependencies> & { reprepareOnRetry?: boolean } = {},
) {
  const recorder = {
    uri: "file:///saved.wav",
    prepareToRecordAsync: vi.fn(async (_signal?: AbortSignal) => {}),
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const deleted = vi.fn();
  const commit = vi.fn();
  const dependencies: VoiceInputControllerDependencies = {
    recorder,
    getTranscriber: () => ({ prepare: async () => prepared }),
    retryFailedRecording: true,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: deleted,
    readDraft: () => ({ ownerKey: "draft", text: "", selection: { start: 0, end: 0 } }),
    commitDraft: commit,
    onStateChange: () => {},
    ...overrides,
  };
  return { controller: new VoiceInputController(dependencies), recorder, deleted, commit };
}

it("keeps failed audio after dismissing the pill and retries without starting capture", async () => {
  const transcribe = vi
    .fn()
    .mockRejectedValueOnce(
      new VoiceTranscriptionError({
        code: "transcription-failed",
        message: "OpenRouter reached a usage limit.",
      }),
    )
    .mockResolvedValueOnce("saved speech");
  const { controller, recorder, deleted, commit } = harness({ locale: "en", transcribe });
  await controller.start();
  await controller.stop();
  expect(controller.currentState).toMatchObject({
    phase: "error",
    errorCode: "quota-reached",
    hasRecording: true,
  });
  expect(deleted).not.toHaveBeenCalled();
  controller.cancel();
  expect(deleted).not.toHaveBeenCalled();
  await controller.start();
  expect(recorder.record).toHaveBeenCalledOnce();
  expect(transcribe.mock.calls).toHaveLength(2);
  expect(commit).toHaveBeenCalledWith("saved speech", { start: 12, end: 12 });
});

it("prepares a fresh native transcriber when preparation failed after audio capture began", async () => {
  const live = Promise.withResolvers<string | null>();
  const saved = Promise.withResolvers<void>();
  const prepared: PreparedVoiceTranscription = {
    locale: "en",
    start: () => live.promise,
    transcribe: async () => {
      throw new Error("failed preparation");
    },
  };
  const prepare = vi
    .fn()
    .mockResolvedValueOnce(prepared)
    .mockResolvedValueOnce({
      locale: "en",
      transcribe: async () => "recovered speech",
    });
  const { controller, recorder, commit, deleted } = harness(prepared, {
    reprepareOnRetry: true,
    getTranscriber: () => ({ prepare }),
    onStateChange: (state) => {
      if (state.phase === "error" && "hasRecording" in state && state.hasRecording) saved.resolve();
    },
  });
  await controller.start();
  live.reject(new Error("native preparation failed"));
  await saved.promise;
  controller.cancel();
  expect(deleted).not.toHaveBeenCalled();
  await controller.start();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(recorder.record).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalled();
});

it("retains streaming audio on failure and retries the saved file through batch transcription", async () => {
  const transcribe = vi.fn(async () => "recovered stream");
  const { controller, recorder, deleted, commit } = harness({
    locale: "en",
    transcribe,
    streaming: {
      finish: async () => {
        throw new Error("disconnected");
      },
    },
  });
  await controller.start();
  await controller.stop();
  expect(deleted).not.toHaveBeenCalled();
  controller.cancel();
  await controller.start();
  expect(recorder.record).toHaveBeenCalledOnce();
  expect(transcribe).toHaveBeenCalledWith("file:///saved.wav", expect.anything());
  expect(commit).toHaveBeenCalled();
});

it("drains interrupted capture before aborting and preserves it for retry", async () => {
  const { controller, recorder, deleted } = harness({
    locale: "en",
    transcribe: async () => "words",
  });
  let signal: AbortSignal | undefined;
  recorder.prepareToRecordAsync.mockImplementation(async (value) => {
    signal = value;
  });
  recorder.stop.mockImplementation(async () => {
    expect(signal?.aborted).toBe(false);
  });
  await controller.start();
  await controller.interruptRecording("Mic disconnected", null, "microphone-disconnected");
  expect(deleted).not.toHaveBeenCalled();
  expect(controller.currentState).toMatchObject({ phase: "error", hasRecording: true });
  expect(signal?.aborted).toBe(true);
});

it("retains audio when stopping capture fails and retries it after dismissal", async () => {
  const { controller, recorder, deleted, commit } = harness({
    locale: "en",
    transcribe: async () => "recovered tail",
  });
  recorder.stop.mockRejectedValueOnce(new Error("worklet disconnected"));
  await controller.start();
  await controller.stop();
  expect(controller.currentState).toMatchObject({
    phase: "error",
    errorCode: "finish-failed",
    hasRecording: true,
  });
  controller.cancel();
  expect(deleted).not.toHaveBeenCalled();
  await controller.start();
  expect(recorder.record).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalled();
});

it("starts a new recording when the saved recording was explicitly deleted", async () => {
  const { controller, recorder } = harness({
    locale: "en",
    transcribe: async () => {
      throw new Error("quota");
    },
  });
  await controller.start();
  await controller.stop();
  Object.assign(recorder, { hasAudio: false });
  await controller.start();
  expect(recorder.record).toHaveBeenCalledTimes(2);
  await controller.stop();
});

it("appends speech to the current draft if its owner changed", () => {
  expect(
    resolveTranscriptCommit(
      { ownerKey: "old", text: "old", selection: { start: 0, end: 3 } },
      { ownerKey: "new", text: "current", selection: { start: 0, end: 0 } },
      "words",
      "en",
    ),
  ).toMatchObject({ kind: "commit", text: "current words" });
});
