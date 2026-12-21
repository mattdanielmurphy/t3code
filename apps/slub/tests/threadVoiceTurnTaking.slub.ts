import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  FRAME_SAMPLES,
  VoiceCall,
  looksIncompleteThought,
  type ReplyPhase,
  type TurnReadiness,
  type VoiceHost,
  type VoiceState,
} from "../threadVoice";
import { openCallAudio, playCallBuffer } from "../threadVoiceAudio";

const { requestMicrophone } = vi.hoisted(() => ({ requestMicrophone: vi.fn() }));
vi.mock("../../web/src/speech/browserMicrophones", () => ({
  chooseRecordingMicrophone: async () => "mic",
}));
vi.mock("../../web/src/speech/requestMicrophone", () => ({ requestMicrophone }));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  requestMicrophone.mockReset();
});

const tick = () => vi.runAllTimersAsync();

async function* pieces(...parts: string[]) {
  for (const part of parts) yield part;
}

function setup(overrides: Partial<VoiceHost> = {}) {
  const states: VoiceState[] = [];
  const previews: string[] = [];
  const transcribe = vi.fn<VoiceHost["transcribe"]>(
    overrides.transcribe ?? (async () => "What changed?"),
  );
  const reply = vi.fn<VoiceHost["reply"]>(overrides.reply ?? (async () => pieces("Done.")));
  const speak = vi.fn<VoiceHost["speak"]>(
    overrides.speak ??
      (async (stream, signal, events) => {
        for await (const part of stream) {
          signal.throwIfAborted();
          events.started(part);
        }
      }),
  );
  const fail = vi.fn();
  const host: VoiceHost = {
    allowed: () => true,
    ...overrides,
    transcribe,
    reply,
    speak,
    update: (state) => states.push(state),
    preview: (text) => {
      previews.push(text);
      overrides.preview?.(text);
    },
    fail,
  };
  const call = new VoiceCall(host);
  function frames(count: number, volume = 0.04) {
    const frame = new Float32Array(FRAME_SAMPLES).fill(volume);
    for (let n = 0; n < count; n++) call.frame(frame);
  }
  const speakAndPause = (voiced = 8, quiet = 26) => {
    frames(voiced);
    frames(quiet, 0);
  };
  return { call, states, previews, transcribe, reply, speak, fail, frames, speakAndPause };
}

it("classifies mid-thought fragments as incomplete and complete turns as ready", () => {
  for (const incomplete of [
    "How many days?",
    "How much time.",
    "Can you?",
    "What I really want to do is.",
    "And?",
    "When somebody?",
    "When somebody",
    "return to the profile selection screen. And",
    "it should maybe make it clear and say,",
    "it should maybe make it clear and say",
    "Check the settings before",
    "Open the",
    "I want to",
    "We should probably, um",
    "Fix the button. I",
    "If we",
    "Wait, let's",
    "Well...",
    "First of all:",
    "I think it's",
    "Can you check whether",
  ]) {
    expect(looksIncompleteThought(incomplete), incomplete).toBe(true);
  }

  for (const complete of [
    "How many days are there in a week?",
    "How many failed?",
    "What did you say?",
    "How much longer?",
    "What changed?",
    "yes",
    "Go on.",
    "Stop reading.",
    "I think so",
    "the complete thought",
    "spoken words",
    "Request for short",
    "When does it run?",
    "When did that start",
    "Turn it on",
    "Fix that",
  ]) {
    expect(looksIncompleteThought(complete), complete).toBe(false);
  }
});

it("joins an auto-punctuated question stem to its continuation without taking a turn in between", async () => {
  const { speakAndPause, transcribe, reply } = setup();
  transcribe.mockResolvedValueOnce("How many days?").mockResolvedValueOnce("Are there in a week?");
  speakAndPause();
  await tick();
  expect(reply).not.toHaveBeenCalled();
  speakAndPause();
  await tick();
  expect(reply.mock.calls.map(([text]) => text)).toEqual(["How many days Are there in a week?"]);
});

it("holds mid-thought pauses locally, ignores empty noise while held, and combines with following speech", async () => {
  const { frames, speakAndPause, states, previews, transcribe, reply } = setup();
  transcribe
    .mockResolvedValueOnce("When somebody")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("clicks the back button, it should return to the profile screen.");

  speakAndPause();
  await tick();

  expect(reply).not.toHaveBeenCalled();
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });
  expect(previews.at(-1)).toBe("When somebody");

  // Brief noise bump that transcribes empty must keep the held transcript without sending or dropping it.
  frames(4);
  frames(26, 0);
  await tick();

  expect(reply).not.toHaveBeenCalled();
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });
  expect(previews.at(-1)).toBe("When somebody");

  speakAndPause();
  await tick();

  expect(reply.mock.calls.map(([text]) => text)).toEqual([
    "When somebody clicks the back button, it should return to the profile screen.",
  ]);
  expect(states.at(-1)).toMatchObject({
    phase: "Listening",
    hasSpeech: false,
    heard: "When somebody clicks the back button, it should return to the profile screen.",
  });
});

it("reads ahead with host.prepare on early pause only, never on continuous preview, and reuses the result", async () => {
  const pendingPrepare = Promise.withResolvers<TurnReadiness>();
  const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(() => pendingPrepare.promise);
  const { frames, transcribe, reply } = setup({ prepare });
  transcribe
    .mockResolvedValueOnce("talking continuously")
    .mockResolvedValueOnce("talking continuously until I pause.");

  // Continuous preview fires at 2 seconds (40 frames) of ongoing speech — must NOT call prepare.
  frames(41);
  await tick();
  expect(transcribe).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();

  // Short early pause (8 silent frames) triggers early recognition + read-ahead prepare.
  frames(9, 0);
  await tick();
  expect(transcribe).toHaveBeenCalledTimes(2);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0]![0]).toBe("talking continuously until I pause.");
  expect(reply).not.toHaveBeenCalled();

  // Completing the full auto pause awaits the in-flight read-ahead prepare without calling it again.
  frames(17, 0);
  await tick();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(reply).not.toHaveBeenCalled();

  pendingPrepare.resolve("ready");
  await tick();
  expect(reply.mock.calls.map(([text]) => text)).toEqual(["talking continuously until I pause."]);
});

it("holds when host.prepare returns hold and passes combined hold + continuation text to the next prepare", async () => {
  const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(async (text) =>
    text.includes("profile screen") ? "ready" : "hold",
  );
  const { speakAndPause, states, previews, transcribe, reply } = setup({ prepare });
  transcribe
    .mockResolvedValueOnce("First check the login flow.")
    .mockResolvedValueOnce("Then open the profile screen.");

  speakAndPause();
  await tick();

  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0]![0]).toBe("First check the login flow.");
  expect(reply).not.toHaveBeenCalled();
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });
  expect(previews.at(-1)).toBe("First check the login flow.");

  speakAndPause();
  await tick();

  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[1]![0]).toBe(
    "First check the login flow. Then open the profile screen.",
  );
  expect(reply.mock.calls.map(([text]) => text)).toEqual([
    "First check the login flow. Then open the profile screen.",
  ]);
});

it("aborts host.prepare on renewed speech during early pause or post-pause wait and combines transcripts", async () => {
  const earlyPrep = Promise.withResolvers<TurnReadiness>();
  const postPausePrep = Promise.withResolvers<TurnReadiness>();
  const prepare = vi
    .fn<NonNullable<VoiceHost["prepare"]>>()
    .mockReturnValueOnce(earlyPrep.promise)
    .mockReturnValueOnce(postPausePrep.promise)
    .mockResolvedValueOnce("ready");
  const { frames, transcribe, reply, states } = setup({ prepare });
  transcribe
    .mockResolvedValueOnce("First part")
    .mockResolvedValueOnce("First part with second clause")
    .mockResolvedValueOnce("and the ending.");

  // 1. Renewed speech during early pause aborts early prepare synchronously.
  frames(8);
  frames(9, 0);
  await tick();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.calls[0]![1].aborted).toBe(false);
  frames(6);
  expect(prepare.mock.calls[0]![1].aborted).toBe(true);
  earlyPrep.resolve("ready");

  // 2. Auto pause completes, prepare is pending; renewed speech aborts prepare and retains transcript.
  frames(26, 0);
  await tick();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[1]![0]).toBe("First part with second clause");
  expect(prepare.mock.calls[1]![1].aborted).toBe(false);
  expect(reply).not.toHaveBeenCalled();

  frames(4);
  expect(prepare.mock.calls[1]![1].aborted).toBe(true);
  postPausePrep.resolve("ready");
  await tick();
  expect(reply).not.toHaveBeenCalled();
  expect(states.at(-1)?.retry).toBe(false);

  // 3. Finishing the continuation combines the retained transcript + following words.
  frames(26, 0);
  await tick();
  expect(prepare).toHaveBeenCalledTimes(3);
  expect(prepare.mock.calls[2]![0]).toBe("First part with second clause and the ending.");
  expect(reply.mock.calls.map(([text]) => text)).toEqual([
    "First part with second clause and the ending.",
  ]);
});

it("allows manual Your Turn to bypass hold while speaking, while held, and while awaiting prepare", async () => {
  // Case A: manual Your Turn while actively speaking a dangling fragment skips prepare & hold.
  {
    const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(async () => "hold");
    const { call, frames, transcribe, reply } = setup({ prepare });
    transcribe.mockResolvedValueOnce("When somebody");
    frames(6);
    call.yourTurn();
    await tick();
    expect(prepare).not.toHaveBeenCalled();
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["When somebody"]);
  }

  // Case B: manual Your Turn while silent on a held transcript sends immediately without re-transcribing.
  {
    const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(async () => "hold");
    const { call, speakAndPause, transcribe, reply, states } = setup({ prepare });
    transcribe.mockResolvedValueOnce("Return to the screen. And");
    speakAndPause();
    await tick();
    expect(reply).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });

    call.yourTurn();
    await tick();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["Return to the screen. And"]);
  }

  // Case C: manual Your Turn stays enabled (hasSpeech=true) during auto-pause recognition & prepare,
  // and clicking it while a late-settling prepare ignores abort unblocks immediately.
  {
    const slowTranscribe = Promise.withResolvers<string>();
    const neverSettlingPrepare = new Promise<TurnReadiness>(() => {});
    const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(() => neverSettlingPrepare);
    const { call, speakAndPause, transcribe, reply, states } = setup({ prepare });
    transcribe.mockReturnValueOnce(slowTranscribe.promise);
    speakAndPause();
    expect(states.at(-1)).toMatchObject({ phase: "Transcribing", hasSpeech: true });

    slowTranscribe.resolve("Wait for it");
    await tick();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ phase: "Transcribing", hasSpeech: true });

    call.yourTurn();
    expect(prepare.mock.calls[0]![1].aborted).toBe(true);
    expect(states.at(-1)?.hasSpeech).toBe(false);
    await tick();
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["Wait for it"]);
  }
});

it("unblocks renewed speech promptly even when an aborted host.prepare ignores abort and never settles", async () => {
  const neverSettlingPrepare = new Promise<TurnReadiness>(() => {});
  const prepare = vi
    .fn<NonNullable<VoiceHost["prepare"]>>()
    .mockReturnValueOnce(neverSettlingPrepare)
    .mockResolvedValueOnce("ready");
  const { speakAndPause, transcribe, reply } = setup({ prepare });
  transcribe.mockResolvedValueOnce("First half").mockResolvedValueOnce("second half.");

  speakAndPause();
  await tick();
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(reply).not.toHaveBeenCalled();

  // Renewed speech aborts prepare and unblocks drain immediately without waiting for the RPC to settle.
  speakAndPause();
  await tick();
  expect(prepare.mock.calls[0]![1].aborted).toBe(true);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[1]![0]).toBe("First half second half.");
  expect(reply.mock.calls.map(([text]) => text)).toEqual(["First half second half."]);
});

it("stops call audio, read-ahead prepare, and pre-dispatch classification on the FIRST above-threshold frame without starting a new utterance", async () => {
  // 1. Pre-dispatch classification aborts on frame 1 while 1-frame noise does not trigger transcription.
  {
    const preDispatch = Promise.withResolvers<AsyncIterable<string>>();
    const { frames, speakAndPause, transcribe, reply, speak, states } = setup({
      reply: async () => preDispatch.promise,
    });
    transcribe.mockResolvedValueOnce("Check the logs.");
    speakAndPause();
    await tick();
    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]![1].aborted).toBe(false);

    frames(1);
    expect(reply.mock.calls[0]![1].aborted).toBe(true);
    expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: false });

    // Silence after a single frame must not accept a new utterance.
    frames(40, 0);
    preDispatch.resolve(pieces("Late reply."));
    await tick();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();
  }

  // 2. Active call audio + observation stop on frame 1.
  {
    const speakingGate = Promise.withResolvers<void>();
    let signals: { playback: AbortSignal; observation: AbortSignal } | undefined;
    const { frames, speakAndPause, transcribe, speak, states } = setup({
      speak: async (stream, signal, events) => {
        signals = { playback: signal, observation: events.observation };
        for await (const part of stream) {
          events.started(part);
          await speakingGate.promise;
        }
      },
    });
    transcribe.mockResolvedValueOnce("Explain the diff.");
    speakAndPause();
    await tick();
    expect(states.at(-1)?.phase).toBe("Speaking");

    frames(1);
    expect(signals?.playback.aborted).toBe(true);
    expect(signals?.observation.aborted).toBe(true);
    expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: false });

    speakingGate.resolve();
    frames(40, 0);
    await tick();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledTimes(1);
  }

  // 3. In-flight read-ahead prepare aborts on frame 1 and retains the transcript for later continuation.
  {
    const slowPrepare = new Promise<TurnReadiness>(() => {});
    const prepare = vi
      .fn<NonNullable<VoiceHost["prepare"]>>()
      .mockReturnValueOnce(slowPrepare)
      .mockResolvedValueOnce("ready");
    const { frames, speakAndPause, transcribe, reply } = setup({ prepare });
    transcribe.mockResolvedValueOnce("Hold this part").mockResolvedValueOnce("and add more.");

    speakAndPause();
    await tick();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0]![1].aborted).toBe(false);

    frames(1);
    expect(prepare.mock.calls[0]![1].aborted).toBe(true);
    await tick();
    expect(reply).not.toHaveBeenCalled();

    // Subsequent full utterance combines with retained transcript.
    speakAndPause();
    await tick();
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["Hold this part and add more."]);
  }
});

it("preserves an explicit manual Your Turn when transcription settles after the user starts the next utterance", async () => {
  const firstTranscribe = Promise.withResolvers<string>();
  const dispatched: string[] = [];
  const { call, frames, speakAndPause, transcribe, reply, speak } = setup({
    reply: async (text, signal) => {
      if (!signal.aborted) dispatched.push(text);
      return pieces(`Reply to ${text}`);
    },
  });
  transcribe
    .mockReturnValueOnce(firstTranscribe.promise)
    .mockResolvedValueOnce("Second follow-up.");

  frames(6);
  call.yourTurn();
  // User starts their next utterance while the explicit manual turn is still transcribing.
  speakAndPause();
  firstTranscribe.resolve("First manual turn.");
  await tick();

  expect(dispatched).toEqual(["First manual turn.", "Second follow-up."]);
  expect(reply).toHaveBeenCalledTimes(2);
  // Only the active second turn speaks; the unobserved first turn's observation aborts after dispatch.
  expect(speak).toHaveBeenCalledTimes(1);
  expect(reply.mock.calls[0]![1].aborted).toBe(true);
});

it("handles a synchronous phase callback inside VoiceHost.reply without throwing", async () => {
  const { speakAndPause, states, reply } = setup({
    reply: async (_text, _signal, phase) => {
      phase("Queued");
      return pieces("Ready.");
    },
  });

  speakAndPause();
  await tick();
  expect(reply).toHaveBeenCalledTimes(1);
  expect(states.map((s) => s.phase)).toContain("Queued");
  expect(states.at(-1)?.phase).toBe("Listening");
});

it("aborts VoiceHost.reply signal synchronously on renewed speech even before dispatch and ignores late streams", async () => {
  const preDispatch = Promise.withResolvers<AsyncIterable<string>>();
  const dispatched: string[] = [];
  const { frames, speakAndPause, transcribe, reply, speak, states } = setup({
    reply: async (text, signal) => {
      if (text === "Check the logs") {
        const stream = await preDispatch.promise;
        if (!signal.aborted) dispatched.push(text);
        return stream;
      }
      dispatched.push(text);
      return pieces("Checking the database now.");
    },
  });
  transcribe
    .mockResolvedValueOnce("Check the logs")
    .mockResolvedValueOnce("Actually check the database.");

  speakAndPause();
  await tick();
  expect(reply).toHaveBeenCalledTimes(1);
  const firstSignal = reply.mock.calls[0]![1];
  expect(firstSignal.aborted).toBe(false);
  expect(states.at(-1)?.phase).toBe("Thinking");

  // Renewed speech arrives BEFORE classification/dispatch completes.
  frames(3);
  expect(firstSignal.aborted).toBe(true);
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });

  // Even if the first reply promise resolves late, it never dispatches or speaks.
  preDispatch.resolve(pieces("Stale log reply."));
  await tick();
  expect(dispatched).toEqual([]);
  expect(speak).not.toHaveBeenCalled();

  frames(5);
  frames(26, 0);
  await tick();
  expect(dispatched).toEqual(["Actually check the database."]);
  expect(speak).toHaveBeenCalledTimes(1);
});

it("immediately stops current, queued, and in-flight call audio on speech and never replays stale speech", async () => {
  const speakingGate = Promise.withResolvers<void>();
  let firstSpeakSignals: { playback: AbortSignal; observation: AbortSignal } | undefined;
  let firstEvents: Parameters<VoiceHost["speak"]>[2] | undefined;
  const spoken: string[] = [];

  const { frames, speakAndPause, transcribe, reply, states } = setup({
    reply: async (text) =>
      text === "Read the summary."
        ? pieces("First stale sentence.", "Second queued sentence.")
        : pieces("Fresh answer."),
    speak: async (stream, signal, events) => {
      if (!firstSpeakSignals) {
        firstSpeakSignals = { playback: signal, observation: events.observation };
        firstEvents = events;
        for await (const part of stream) {
          signal.throwIfAborted();
          spoken.push(part);
          events.started(part);
          await speakingGate.promise;
        }
        return;
      }
      for await (const part of stream) {
        signal.throwIfAborted();
        spoken.push(part);
        events.started(part);
      }
    },
  });
  transcribe
    .mockResolvedValueOnce("Read the summary.")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("What does that mean?");

  speakAndPause();
  await tick();
  expect(states.at(-1)?.phase).toBe("Speaking");
  expect(spoken).toEqual(["First stale sentence."]);

  // Speech starts: BOTH playback and observation abort synchronously.
  frames(3);
  expect(firstSpeakSignals?.playback.aborted).toBe(true);
  expect(firstSpeakSignals?.observation.aborted).toBe(true);

  // Late started/paused callbacks from the aborted speak call are ignored.
  firstEvents?.started("Late phantom sentence.");
  firstEvents?.paused();
  expect(states.at(-1)?.phase).toBe("Listening");

  speakingGate.resolve();
  // Empty barge-in must NOT replay the interrupted stale speech.
  frames(26, 0);
  await tick();
  expect(spoken).toEqual(["First stale sentence."]);
  expect(reply).toHaveBeenCalledTimes(1);
  expect(states.at(-1)?.phase).toBe("Listening");

  // Asking a question afterwards must speak only the fresh answer and never replay the old reply.
  speakAndPause();
  await tick();
  expect(spoken).toEqual(["First stale sentence.", "Fresh answer."]);
  expect(states.at(-1)?.phase).toBe("Listening");
});

it("consumes unambiguous narration controls and legacy Go on after interrupted narration without calling prepare or reply, while preserving bare Stop for urgent task stop", async () => {
  // 1. Unambiguous narration stop controls and legacy continue phrases on interrupted narration
  // never call prepare, never dispatch a turn, and never replay stale audio.
  for (const control of [
    "Stop",
    "Stop reading.",
    "Stop talking.",
    "Please be quiet",
    "Go on.",
    "Keep going",
  ]) {
    const speakingGate = Promise.withResolvers<void>();
    const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(async () => "ready");
    const spoken: string[] = [];
    const { frames, speakAndPause, transcribe, reply, states } = setup({
      prepare,
      reply: async () => pieces("First passage.", "Second stale passage."),
      speak: async (stream, signal, events) => {
        for await (const part of stream) {
          signal.throwIfAborted();
          spoken.push(part);
          events.started(part);
          await speakingGate.promise;
        }
      },
    });
    transcribe.mockResolvedValueOnce("Read the summary.").mockResolvedValueOnce(control);

    speakAndPause();
    await tick();
    expect(states.at(-1)?.phase).toBe("Speaking");
    expect(reply).toHaveBeenCalledTimes(1);
    const prepareCallsBeforeControl = prepare.mock.calls.length;

    frames(1);
    speakingGate.resolve();
    frames(5);
    frames(26, 0);
    await tick();

    expect(prepare, control).toHaveBeenCalledTimes(prepareCallsBeforeControl);
    expect(reply, control).toHaveBeenCalledTimes(1);
    expect(spoken, control).toEqual(["First passage."]);
    expect(states.at(-1), control).toMatchObject({ phase: "Listening", hasSpeech: false });
  }

  // 2. Bare "Stop" while slow work is pending stays eligible for urgent task stop dispatch.
  {
    const slowTurn = Promise.withResolvers<AsyncIterable<string>>();
    const { frames, speakAndPause, transcribe, reply } = setup({
      reply: async (text) =>
        text === "Run the slow migration." ? slowTurn.promise : pieces("Stopped."),
    });
    transcribe.mockResolvedValueOnce("Run the slow migration.").mockResolvedValueOnce("Stop");

    speakAndPause();
    await tick();
    expect(reply).toHaveBeenCalledTimes(1);

    frames(1);
    expect(reply.mock.calls[0]![1].aborted).toBe(true);
    frames(5);
    frames(26, 0);
    await tick();
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["Run the slow migration.", "Stop"]);
  }

  // 3. "Go on." while slow work is pending (without interrupted narration) or when idle still dispatches.
  {
    const slowTurn = Promise.withResolvers<AsyncIterable<string>>();
    const { speakAndPause, transcribe, reply } = setup({
      reply: async (text) =>
        text === "Start the build." ? slowTurn.promise : pieces("Continuing."),
    });
    transcribe.mockResolvedValueOnce("Start the build.").mockResolvedValueOnce("Go on.");
    speakAndPause();
    await tick();
    speakAndPause();
    await tick();
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["Start the build.", "Go on."]);
  }

  // 4. Explicit Stop reading spoken while a prior fragment is held is consumed without merging,
  // preparing, or routing, preserving the held words for the real continuation.
  {
    const prepare = vi
      .fn<NonNullable<VoiceHost["prepare"]>>()
      .mockResolvedValueOnce("hold")
      .mockResolvedValueOnce("ready");
    const { speakAndPause, transcribe, reply, previews, states } = setup({ prepare });
    transcribe
      .mockResolvedValueOnce("When somebody")
      .mockResolvedValueOnce("Stop reading.")
      .mockResolvedValueOnce("clicks save.");

    speakAndPause();
    await tick();
    expect(reply).not.toHaveBeenCalled();
    expect(previews.at(-1)).toBe("When somebody");

    speakAndPause();
    await tick();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
    expect(previews.at(-1)).toBe("When somebody");
    expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });

    speakAndPause();
    await tick();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare.mock.calls[1]![0]).toBe("When somebody clicks save.");
    expect(reply.mock.calls.map(([text]) => text)).toEqual(["When somebody clicks save."]);
  }
});

it("keeps listening during pending slow work phases and accepts renewed speech immediately", async () => {
  let reportPhase: ((phase: ReplyPhase) => void) | undefined;
  const slowTurn = Promise.withResolvers<AsyncIterable<string>>();
  const { frames, speakAndPause, transcribe, reply, states } = setup({
    reply: async (text, _signal, phase) => {
      if (text === "Run the full suite.") {
        reportPhase = phase;
        phase("Queued");
        return slowTurn.promise;
      }
      return pieces("Quick status answer.");
    },
  });
  transcribe
    .mockResolvedValueOnce("Run the full suite.")
    .mockResolvedValueOnce("Quick status check.");

  speakAndPause();
  await tick();
  expect(states.at(-1)?.phase).toBe("Queued");

  reportPhase?.("Waiting for input");
  expect(states.at(-1)?.phase).toBe("Waiting for input");

  // User speaks while slow work is waiting — immediately interrupts observation and takes the new turn.
  frames(3);
  expect(reply.mock.calls[0]![1].aborted).toBe(true);
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });

  frames(5);
  frames(26, 0);
  await tick();
  expect(reply.mock.calls.map(([text]) => text)).toEqual([
    "Run the full suite.",
    "Quick status check.",
  ]);
  expect(states.at(-1)?.phase).toBe("Listening");
});

it("retains the full transcript for explicit retry if host.prepare rejects unexpectedly", async () => {
  const prepare = vi.fn<NonNullable<VoiceHost["prepare"]>>(async () => {
    throw new Error("classifier unavailable");
  });
  const { call, states, speakAndPause, transcribe, reply } = setup({ prepare });
  transcribe
    .mockResolvedValueOnce("When somebody")
    .mockResolvedValueOnce("presses Escape, close the dialog.");

  speakAndPause();
  await tick();
  expect(reply).not.toHaveBeenCalled();

  speakAndPause();
  await tick();
  expect(reply).not.toHaveBeenCalled();
  expect(states.at(-1)?.notice).toContain("Your Turn to retry");
  call.yourTurn();
  await tick();
  expect(reply.mock.calls.map(([text]) => text)).toEqual([
    "When somebody presses Escape, close the dialog.",
  ]);
});

it("stops active audio synchronously on hang-up and prevents overlapping play calls in openCallAudio", async () => {
  const sources: Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn(),
    applyConstraints: vi.fn(),
    getSettings: () => ({ echoCancellation: true }),
  };
  requestMicrophone.mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] });
  vi.stubGlobal(
    "AudioContext",
    class {
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: vi.fn() };
      createMediaStreamSource = () => ({ connect: vi.fn() });
      decodeAudioData = vi.fn(async () => ({ duration: 3 }) as AudioBuffer);
      createBufferSource = () => {
        const source = {
          start: vi.fn(),
          stop: vi.fn(),
          connect: vi.fn(),
          disconnect: vi.fn(),
          onended: null as (() => void) | null,
        };
        sources.push(source);
        return source;
      };
      close = vi.fn();
      resume = vi.fn();
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { close: vi.fn(), postMessage: vi.fn(), onmessage: null };
      connect = vi.fn();
      disconnect = vi.fn();
    },
  );

  const callStop = new AbortController();
  const handle = await openCallAudio(callStop.signal, vi.fn(), vi.fn());
  const buf1 = await handle.decode(new Uint8Array([1, 2, 3]));
  const buf2 = await handle.decode(new Uint8Array([4, 5, 6]));

  const first = handle.play(buf1, new AbortController().signal, vi.fn());
  const second = handle.play(buf2, new AbortController().signal, vi.fn());
  expect(sources[0]!.stop).toHaveBeenCalledOnce();
  await expect(first).rejects.toThrow();

  callStop.abort();
  expect(sources[1]!.stop).toHaveBeenCalledOnce();
  await expect(second).rejects.toThrow();
  await expect(handle.decode(new Uint8Array([7]))).rejects.toThrow();

  // Synchronous abort inside started() settles cleanly even if stop() throws.
  const abortInStarted = new AbortController();
  const flakySource = {
    start: vi.fn(),
    stop: vi.fn(() => {
      throw new Error("already stopped");
    }),
    connect: vi.fn(),
    disconnect: vi.fn(),
    onended: null as (() => void) | null,
  };
  const context = {
    currentTime: 0,
    destination: {},
    createBufferSource: () => flakySource,
  } as unknown as BaseAudioContext;
  await expect(
    playCallBuffer(context, { duration: 2 } as AudioBuffer, abortInStarted.signal, () => {
      abortInStarted.abort();
    }),
  ).rejects.toThrow();
});
