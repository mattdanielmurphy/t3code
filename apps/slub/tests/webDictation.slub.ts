import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type SpeechStreamText,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { VoiceInputSession, type VoiceInputTarget } from "../overrides/voiceInputSession";
import { prepareDictation } from "../dictationContextContract";

const platform = vi.hoisted(() => ({
  options: null as SpeechTranscriptionOptions | null,
  preview: (_text: SpeechStreamText) => {},
  result: "",
}));
vi.mock("../overrides/browserVoiceInput", () => ({
  createAppleSpeechVoiceInputPlatform: (input: {
    onText: typeof platform.preview;
    getTranscriptionOptions: () => SpeechTranscriptionOptions;
  }) => {
    platform.preview = input.onText;
    return {
      recorder: {
        uri: "blob:synthetic",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      cancelRecording: async () => {},
      deleteRecording: async () => {},
      updateRecording: () => {},
      transcriber: {
        prepare: async () => {
          platform.options = input.getTranscriptionOptions();
          return { locale: "en", transcribe: async () => platform.result };
        },
      },
    };
  },
}));
vi.mock("../../web/src/speech/voiceConsent", () => ({
  bindAudioGrant: () => () => true,
  readCleanupGrant: () => null,
}));
vi.mock("../../web/src/components/ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("../extensionPage", () => ({
  extensionMicNeedsPermission: () => false,
  onExtensionMicReady: () => () => {},
}));

it("keeps the original web editor's evidence through adoption and out of provider options", async () => {
  const session = new VoiceInputSession({
    prepared: null,
    grantId: "test",
    cloudModel: undefined,
    cloudProvider: undefined,
  });
  const commitDraft = vi.fn();
  const target: VoiceInputTarget = {
    ownerKey: "thread A",
    persistent: true,
    label: null,
    open: null,
    prepareDictation: () =>
      prepareDictation({ threadId: "A", rows: [], focus: ["Fort Saskatchewan"] }),
    readDraft: () => ({ text: "", selection: { start: 0, end: 0 } }),
    commitDraft,
    readContext: () => ({
      environmentId: EnvironmentId.make("environment"),
      projectName: null,
      projectWords: [],
      clientSettings: { ...DEFAULT_CLIENT_SETTINGS, speechRemoveFillerWords: false },
      cleanup: false,
      cleanupPrepared: null,
    }),
  };
  try {
    await session.start(target);
    expect(session.state.phase).toBe("recording");
    expect(platform.options).toBeTruthy();
    expect(JSON.stringify(platform.options)).not.toContain("Saskatchewan");
    platform.preview({ committed: "near", tentative: " Port Saskatchewan" });
    expect(session.getActivity().preview).toEqual({
      committed: "near",
      tentative: " Fort Saskatchewan",
    });
    const ignored = vi.fn();
    await session.start({ ...target, ownerKey: "thread B", commitDraft: ignored });
    session.adopt({ ...target, prepareDictation: () => undefined });
    platform.result = "near Port Saskatchewan.";
    await session.stop();
    expect(commitDraft.mock.calls[0]?.[0]).toBe("near Fort Saskatchewan.");
    expect(ignored).not.toHaveBeenCalled();
    await session.start({
      ...target,
      ownerKey: "thread B",
      prepareDictation: () => undefined,
      commitDraft: ignored,
    });
    await session.stop();
    expect(ignored.mock.calls[0]?.[0]).toBe("near Port Saskatchewan.");
  } finally {
    session.dispose();
  }
});
