import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, type CloudSpeechProvider } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { createBrowserVoiceInputPlatform } from "../overrides/browserVoiceInput";
import type { createBrowserPcmCapture } from "../overrides/browserPcmCapture";

const mock = vi.hoisted(() => ({
  open: vi.fn(() => ({ feed: vi.fn(), cancel: vi.fn() })),
  status: vi.fn(() => ({ supported: true, state: "ready", supportsStreaming: true })),
  url: vi.fn(() => "wss://paired.test/voice"),
}));
vi.mock("../overrides/browserPcmCapture", () => ({
  createBrowserPcmCapture: (_input: unknown, prepare: unknown) => prepare,
}));
vi.mock("../../web/src/components/ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("../../web/src/speech/appleSpeech", () => ({}));
vi.mock("../../web/src/speech/runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: async (value: unknown) => value,
}));
vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: mock.status,
  getEnvironmentSpeechStreamUrl: mock.url,
  openSpeechStream: mock.open,
}));

it("previews a batch destination only on its approved computer and keeps the selected final", async () => {
  const computer = {} as PreparedConnection;
  let enabled = true;
  let allowed = true;
  const prepare = createBrowserVoiceInputPlatform({
    prepared: computer,
    cloudProvider: "groq" as CloudSpeechProvider,
    hasAudioConsent: () => allowed,
    getTranscriptionOptions: () => DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    getStreamingEnabled: () => enabled,
    getMicrophoneId: () => "",
    onLevel: vi.fn(),
    onDurationLimit: vi.fn(),
    onText: vi.fn(),
    onError: vi.fn(),
  }) as unknown as Parameters<typeof createBrowserPcmCapture>[1];
  const start = () => prepare({ signal: new AbortController().signal }, () => true, vi.fn());
  const value = await start();
  expect(mock.url).toHaveBeenCalledExactlyOnceWith(computer);
  expect(mock.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: "wss://paired.test/voice" }),
  );
  expect(value.preview).toBeDefined();
  expect(value.streaming).toBeUndefined();
  expect(value.transcribe).toBeTypeOf("function");
  mock.status.mockReturnValueOnce({
    supported: true,
    state: "missing-model",
    supportsStreaming: true,
  });
  expect((await start()).preview).toBeUndefined();
  allowed = false;
  expect((await start()).preview).toBeUndefined();
  enabled = false;
  expect((await start()).preview).toBeUndefined();
  expect(mock.open).toHaveBeenCalledOnce();
});
