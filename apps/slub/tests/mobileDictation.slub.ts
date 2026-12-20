import { beforeEach, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../packages/client-runtime/src/voice-input/controller";
import {
  createVoiceInputTarget,
  VoiceInputSession,
} from "../../mobile/src/features/voice-input/voiceInputSession";
import { prepareDictation } from "../dictationContextContract";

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
