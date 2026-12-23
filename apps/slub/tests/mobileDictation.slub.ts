import { beforeEach, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../packages/client-runtime/src/voice-input/controller";
import {
  createVoiceInputTarget,
  VoiceInputSession,
} from "../../mobile/src/features/voice-input/voiceInputSession";
import { prepareDictation, type CorrectDictation } from "../dictationContextContract";
import { correctDictation } from "../dictationCorrections";
import { applyFiller, observeFiller } from "../mobileFillerContract";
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

function recording(
  ownerKey: string,
  final: () => Promise<string>,
  options?: { maxLength?: number; contextualCorrection?: CorrectDictation },
) {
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
    maxLength: options?.maxLength,
    correctDictation: options?.contextualCorrection,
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
    write: target.commitDraft,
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
  const final = vi.fn(async () => "More boats.").mockRejectedValueOnce(new Error("offline"));
  using phone = recording("thread", final);
  await phone.start();
  phone.preview(", More");
  expect(phone.read().text).toBe("Ask more today");
  await phone.session.controller.stop();
  expect(phone.session.getSnapshot().state.phase).toBe("error");
  phone.edit("Please ask more! today", 16);
  await phone.session.retry();
  expect(phone.record).toHaveBeenCalledOnce();
  expect(phone.read().text).toBe("Please ask more! boats today");
});

it("keeps contextual correction on a retried inline answer while preserving edits", async () => {
  const final = vi
    .fn(async () => "About Port Saskatchewan tomorrow.")
    .mockRejectedValueOnce(new Error("offline"));
  using phone = recording("thread-question", final, {
    contextualCorrection: prepareDictation({
      threadId: "A",
      rows: [],
      focus: ["Fort Saskatchewan"],
    }),
  });
  await phone.start();
  phone.preview("About Port Saskatchewan");
  expect(phone.read().text).toBe("Ask about Fort Saskatchewan today");
  await phone.session.controller.stop();
  expect(phone.session.getSnapshot().state.phase).toBe("error");
  const edited = "Please ask about Fort Saskatchewan!";
  phone.edit(`${edited} today`, edited.length);
  await phone.session.retry();
  expect(phone.record).toHaveBeenCalledOnce();
  const extended = `${edited} tomorrow`;
  expect(phone.read()).toEqual({
    text: `${extended} today`,
    selection: { start: extended.length, end: extended.length },
  });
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
  using phone = recording("thread-question", async () => "Eve", { maxLength: 15 });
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

it("offers a single tap through live revisions and preserves the user's selection on undo", () => {
  const text = "Maybe I think, we should wait";
  const first = observeFiller("Maybe I thin", "Maybe I think", null);
  expect(first.tap).toBe(true);
  const revised = observeFiller("Maybe I think", text, first.cue);
  expect(revised.tap).toBe(false);
  const selection = { start: 8, end: text.length };
  const removed = applyFiller(revised.cue!, text, selection)!;
  expect(removed.text).toBe("Maybe we should wait");
  expect(removed.selection).toEqual({ start: 6, end: removed.text.length });
  expect(applyFiller(removed.cue!, removed.text, removed.selection)).toEqual({
    text,
    selection,
    cue: null,
  });
  expect(observeFiller(text, text + " longer", null).cue).toBeNull();
});

it("rejects a stale action, a dismissed composer, and edits after removal", () => {
  const text = "I think yes";
  const cue = observeFiller("", text, null).cue!;
  const selection = { start: 0, end: 0 };
  expect(applyFiller(cue, null, selection)).toBeNull();
  expect(applyFiller(cue, text + "!", selection)).toBeNull();
  const removed = applyFiller(cue, text, selection)!;
  expect(applyFiller(removed.cue!, "yes!", selection)).toBeNull();
  expect(observeFiller(removed.text, "yes!", removed.cue).cue).toBeNull();
});

it("keeps quoted examples, unfinished quotes, code and longer words out of the cue", () => {
  for (const text of ['"I think"', "“I think", "'I think'", "`I think`", "I thinker"]) {
    expect(observeFiller("", text, null)).toEqual({ cue: null, tap: false });
  }
});

it("targets the inserted occurrence and keeps existing uncertainty intact", () => {
  const original = "I think it will rain.";
  const text = "I think, " + original;
  const suggestion = observeFiller(original, text, null);
  expect(applyFiller(suggestion.cue!, text, { start: 0, end: 0 })?.text).toBe(original);
});

it("keeps an explicit removal through a later interim and final result", async () => {
  using phone = recording("reaction", async () => "I think blue boats");
  await phone.start();
  const before = phone.read().text;
  phone.preview("I think blue");
  const { text, selection } = phone.read();
  const cue = observeFiller(before, text, null).cue!;
  const removed = applyFiller(cue, text, selection)!;
  phone.write(removed.text, removed.selection);
  phone.preview("I think blue boats");
  await phone.session.controller.stop();
  expect(phone.read().text).toBe("Ask blue boats today");
});
