import { beforeEach, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../packages/client-runtime/src/voice-input/controller";
import {
  createVoiceInputTarget,
  VoiceInputSession,
} from "../../mobile/src/features/voice-input/voiceInputSession";
import { prepareDictation } from "../dictationContextContract";
import { correctDictation } from "../dictationCorrections";
import { loadMobileCorrections } from "../mobileInlineDictationContract";

vi.mock("../../mobile/src/i18n/messages", () => ({ m: (message: string) => message }));
beforeEach(() => resetVoiceInputGlobalsForTests());

const raw = "It's got drain and spin, but not Rensen's been.";
const expected = "It's got Drain & Spin, but not Rinse & Spin.";

it.each(["batch", "stream", "retry"])(
  "inserts only corrected new speech with the phone %s path",
  async (path) => {
    const transcribe = vi.fn(async () => raw);
    if (path === "retry") transcribe.mockRejectedValueOnce(new Error("offline"));
    const record = vi.fn();
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///synthetic.wav",
        prepareToRecordAsync: async () => {},
        record,
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({
          locale: "en",
          transcribe,
          ...(path === "stream" ? { streaming: { finish: async () => raw } } : {}),
        }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: async () => {},
      retryFailedRecording: true,
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    let draft = "rinse and spin. ";
    const commit = vi.fn();
    const target = {
      ...createVoiceInputTarget("answer", () => draft, commit, {
        start: draft.length,
        end: draft.length,
      }),
      correctDictation: prepareDictation({
        threadId: "A",
        rows: [],
        focus: ["Choose Rinse & Spin."],
      }),
    };
    await session.start(target);
    // These members live in the built Slub overlay.
    const phone = session as VoiceInputSession & {
      updateTranscript: (text: { committed: string; tentative: string }) => void;
    };
    phone.updateTranscript({
      committed: "It's got drain and spin,",
      tentative: "but not Rensen's been.",
    });
    expect(session.getSnapshot()).toMatchObject({ liveTranscript: expected });
    await session.start(createVoiceInputTarget("other", () => "", vi.fn(), { start: 0, end: 0 }));
    draft = "edited " + draft;
    await session.controller.stop();
    if (path === "retry") {
      expect(commit).not.toHaveBeenCalled();
      await session.retry();
    }
    expect(record).toHaveBeenCalledOnce();
    expect(commit.mock.calls[0]?.[0]).toBe(draft + expected);
    expect(session.getSnapshot()).toMatchObject({ liveTranscript: "" });
    const second = vi.fn();
    await session.start(createVoiceInputTarget("other", () => "", second, { start: 0, end: 0 }));
    await session.controller.stop();
    expect(second.mock.calls[0]?.[0]).toBe(raw);
  },
);

function recording(ownerKey: string, final: () => Promise<string>, maxLength?: number) {
  const record = vi.fn();
  const session = new VoiceInputSession({
    recorder: {
      uri: "file:///inline.wav",
      prepareToRecordAsync: async () => {},
      record,
      stop: async () => {},
    },
    getTranscriber: () => ({ prepare: async () => ({ locale: "en", transcribe: final }) }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    retryFailedRecording: true,
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  }) as VoiceInputSession & {
    updateTranscript: (text: { committed: string; tentative: string }) => void;
    onEditorChange: (owner: string, text: string) => void;
  };
  let draft = { text: "Ask old today", selection: { start: 4, end: 7 } };
  let active = true;
  const target = {
    inline: true,
    maxLength,
    ownerKey,
    readDraft: () => (active ? { ownerKey, ...draft } : null),
    commitDraft: (text: string, selection: { start: number; end: number }) => {
      draft = { text, selection };
    },
  };
  return {
    session,
    record,
    start: () => session.start(target),
    preview: (tentative: string) => session.updateTranscript({ committed: "", tentative }),
    edit(text: string, caret: number) {
      draft = { text, selection: { start: caret, end: caret } };
      session.onEditorChange(ownerKey, text);
    },
    read: () => draft,
    dismiss: () => {
      active = false;
    },
    [Symbol.dispose]: () => session.dispose(),
  };
}

it.each(["thread", "thread-question", "reaction"])(
  "keeps the %s editable and preserves a moved cursor through a late final",
  async (owner) => {
    const result = Promise.withResolvers<string>();
    using phone = recording(owner, () => result.promise);
    await phone.start();
    phone.preview("John");
    expect(phone.session.getSnapshot()).toMatchObject({ liveTranscript: "" });
    expect(phone.read()).toEqual({ text: "Ask John today", selection: { start: 8, end: 8 } });
    phone.edit("Ask John, today", 9);
    phone.preview("John please");
    expect(phone.read()).toEqual({
      text: "Ask John, please today",
      selection: { start: 16, end: 16 },
    });
    const stopping = phone.session.controller.stop();
    phone.edit("Ask Jon, please today!", 7);
    result.resolve("John please call");
    await stopping;
    expect(phone.read()).toEqual({
      text: "Ask Jon, please call today!",
      selection: { start: 7, end: 7 },
    });
    phone.preview("stale");
    expect(phone.read().text).toBe("Ask Jon, please call today!");
  },
);

it("replays kept audio over the same span after edits during a failed stop", async () => {
  const final = vi.fn(async () => "blue boats").mockRejectedValueOnce(new Error("offline"));
  using phone = recording("thread", final);
  await phone.start();
  phone.preview("blue");
  await phone.session.controller.stop();
  expect(phone.session.getSnapshot().state.phase).toBe("error");
  phone.edit("Please ask blue! today", 16);
  await phone.session.retry();
  expect(phone.record).toHaveBeenCalledOnce();
  expect(phone.read().text).toBe("Please ask blue! boats today");
});

it("does not restore a dismissed reply with a late result", async () => {
  using phone = recording("reaction", async () => "revised");
  await phone.start();
  phone.preview("first");
  phone.dismiss();
  phone.preview("late");
  await phone.session.controller.stop();
  expect(phone.read().text).toBe("Ask first today");
  expect(phone.session.getSnapshot().state.errorCode).toBe("draft-changed");
});

it("rejects an oversized interim without sacrificing the existing reply or the next revision", async () => {
  using phone = recording("thread-question", async () => "Eve", 15);
  await phone.start();
  phone.preview("Jo");
  phone.preview("Josephine");
  expect(phone.read().text).toBe("Ask Jo today");
  await phone.session.controller.stop();
  expect(phone.read().text).toBe("Ask Eve today");
});

it("learns only settled manual changes to dictated words in the current profile", async () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  vi.useFakeTimers();
  try {
    await loadMobileCorrections(storage, "one");
    for (let i = 0; i < 2; i++) {
      using phone = recording("thread", async () => "Lerna");
      await phone.start();
      phone.preview("Lerna");
      await phone.session.controller.stop();
      phone.edit("Ask Lera today", 8);
      phone.edit("Ask Lenna today", 9);
      await vi.advanceTimersByTimeAsync(1300);
    }
    expect(Array.from(data.values())).toEqual([
      JSON.stringify([
        ["Lerna", "Lenna"],
        ["Lerna", "Lenna"],
      ]),
    ]);
    expect(correctDictation("Lerna")).toBe("Lenna");
    await loadMobileCorrections(storage, "two");
    expect(correctDictation("Lerna")).toBe("Lerna");
    await loadMobileCorrections(storage, "one");
    expect(correctDictation("Lerna")).toBe("Lenna");
  } finally {
    await loadMobileCorrections(storage, null);
    vi.useRealTimers();
  }
});
