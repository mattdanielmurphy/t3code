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
  result: "" as string | Promise<string>,
  update: vi.fn(),
  learn: vi.fn(),
  record: vi.fn(),
}));
vi.mock("../dictationCorrections", () => ({
  correctDictation: (text: string) => text.replace("speling", "spelling"),
  learnDictationEdit: platform.learn,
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
        record: platform.record,
        stop: async () => {},
      },
      cancelRecording: async () => {},
      deleteRecording: async () => {},
      updateRecording: platform.update,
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

function inlineFixture(limit?: number) {
  platform.record.mockClear();
  platform.learn.mockClear();
  platform.update.mockClear();
  const session = new VoiceInputSession({
    prepared: null,
    grantId: "test",
    cloudModel: undefined,
    cloudProvider: undefined,
  });
  let draft = { text: "private  end", selection: { start: 8, end: 8 } };
  const target: VoiceInputTarget = {
    ownerKey: "reply",
    label: null,
    persistent: false,
    open: null,
    inlineDictation: true,
    dictationLimit: limit,
    readDraft: () => draft,
    commitDraft: (text, selection) => {
      draft = { text, selection };
    },
    readContext: () => ({
      environmentId: EnvironmentId.make("test"),
      projectName: null,
      projectWords: [],
      clientSettings: { ...DEFAULT_CLIENT_SETTINGS, speechRemoveFillerWords: false },
      cleanup: false,
      cleanupPrepared: null,
    }),
  };
  return {
    session,
    target,
    read: () => draft.text,
    edit: (text: string) => {
      draft = { text, selection: { start: text.length - 4, end: text.length - 4 } };
      session.manualEdit(target.ownerKey, text);
    },
  };
}

it("replays a late result over a manual correction, learns only the dictated span and sends it once", async () => {
  const { session, target, edit, read } = inlineFixture();
  const final = Promise.withResolvers<string>();
  const submit = vi.fn();
  try {
    platform.result = final.promise;
    await session.start(target);
    platform.preview({ committed: "speling", tentative: "woad" });
    expect(read()).toBe("private spelling woad end");
    expect(session.getActivity().preview).toBeNull();
    expect(session.queueSubmission("reply", submit)).toBe(true);
    const idle = Promise.withResolvers<void>();
    session.subscribe(() => {
      if (session.state.phase === "idle") idle.resolve();
    });
    edit("private spelling wor end");
    edit("private spelling word end");
    expect(platform.learn).not.toHaveBeenCalled();
    final.resolve("speling woad now.");
    await idle.promise;
    expect(read()).toBe("private spelling word now. end");
    expect(submit).toHaveBeenCalledExactlyOnceWith(read());
    expect(platform.learn).toHaveBeenCalledExactlyOnceWith({
      before: "spelling woad now.",
      after: "spelling word now.",
    });
    expect(platform.update).toHaveBeenCalledWith({
      status: "done",
      lastError: null,
      editedTranscript: "spelling word now.",
    });
  } finally {
    session.dispose();
  }
});

it("learns a deliberate correction after the recording ends, skipping unfinished typing", async () => {
  const { session, target, edit } = inlineFixture();
  try {
    platform.result = "woad";
    await session.start(target);
    await session.stop();
    vi.useFakeTimers();
    edit("private wor end");
    vi.advanceTimersByTime(500);
    edit("private word end");
    expect(platform.learn).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(platform.learn).toHaveBeenCalledExactlyOnceWith({ before: "woad", after: "word" });
  } finally {
    vi.useRealTimers();
    session.dispose();
  }
});

it("retains edits through a failed final and a retry without creating another recording", async () => {
  const { session, target, edit, read } = inlineFixture();
  try {
    await session.start(target);
    platform.preview({ committed: "one", tentative: "" });
    platform.result = Promise.reject(new Error("offline"));
    await session.stop();
    expect(session.state.phase).toBe("error");
    edit("private one! end");
    platform.result = "one two";
    await session.retry();
    expect(read()).toBe("private one! two end");
    expect(platform.record).toHaveBeenCalledTimes(1);
  } finally {
    session.dispose();
  }
});

it("cannot publish a cancelled late result or send the recovery", async () => {
  const { session, target, edit, read } = inlineFixture();
  const final = Promise.withResolvers<string>();
  const send = vi.fn();
  try {
    platform.result = final.promise;
    await session.start(target);
    platform.preview({ committed: "one", tentative: "" });
    edit("private one? end");
    expect(session.queueSubmission("reply", send)).toBe(true);
    session.cancel();
    final.resolve("stale");
    platform.preview({ committed: "stale", tentative: "" });
    expect(read()).toBe("private one? end");
    platform.result = "two";
    await session.start(target);
    await session.stop();
    expect(read()).toBe("private one? two end");
    expect(send).not.toHaveBeenCalled();
  } finally {
    session.dispose();
  }
});

it("refuses an overlong result without truncating the suffix or moving the live span", async () => {
  const { session, target, read } = inlineFixture(18);
  try {
    await session.start(target);
    platform.preview({ committed: "test", tentative: "" });
    platform.preview({ committed: "this is too long", tentative: "" });
    expect(read()).toBe("private test end");
    platform.result = "tests";
    await session.stop();
    expect(read()).toBe("private tests end");
  } finally {
    session.dispose();
  }
});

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
