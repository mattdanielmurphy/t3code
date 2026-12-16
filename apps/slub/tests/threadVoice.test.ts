import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import {
  FRAME_SAMPLES,
  VoiceCall,
  isYourTurnKey,
  type VoiceHost,
  type VoiceState,
} from "../threadVoice";
import { spokenVoiceReply, voiceReply } from "../threadVoiceReply";

it("speaks link labels and leaves bare addresses in the written reply", () => {
  expect(spokenVoiceReply("[Read **the guide**](https://example.invalid/?a=2) first.")).toBe(
    "Read the guide first.",
  );
  for (const address of [
    "https://example.invalid/some/path?q=1#two",
    "<http://example.invalid>",
    "www.example.invalid/path",
    "[https://example.invalid](https://example.invalid)",
    "`t3-thread://v2/local/123`",
    "HTTPS://EXAMPLE.INVALID/notes",
  ]) {
    expect(spokenVoiceReply(`See ${address}, then continue.`)).toBe(
      "See the link in the thread, then continue.",
    );
  }
  expect(spokenVoiceReply("Sources (https://example.invalid). Next.")).toBe(
    "Sources (the link in the thread). Next.",
  );
  expect(spokenVoiceReply("Use [the site](https://example.invalid) and www.example.invalid!")).toBe(
    "Use the site and the link in the thread!",
  );
  expect(spokenVoiceReply("Use HTTPS and the `URL` field.")).toBe("Use HTTPS and the URL field.");
});

it("removes long URLs before shortening the voice reply", () => {
  const result = spokenVoiceReply(`Read https://example.invalid/${"x".repeat(650)}. Keep this.`);
  expect(result).toBe("Read the link in the thread. Keep this.");
  expect(spokenVoiceReply("Testing ".repeat(100))).toMatch(/\. More in the thread\.$/);
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const tick = () => vi.runAllTimersAsync();

function setup(overrides: Partial<VoiceHost> = {}) {
  const states: VoiceState[] = [];
  const transcribe = vi.fn<VoiceHost["transcribe"]>(
    overrides.transcribe ?? (async () => "What changed?"),
  );
  const reply = vi.fn<VoiceHost["reply"]>(overrides.reply ?? (async () => "Yes, a few changes."));
  const speak = vi.fn<VoiceHost["speak"]>(
    overrides.speak ?? (async (_text, _signal, started) => started()),
  );
  const fail = vi.fn();
  const call = new VoiceCall({
    allowed: () => true,
    ...overrides,
    transcribe,
    reply,
    speak,
    update: (state) => states.push(state),
    fail,
  });
  function frames(count: number, volume = 0.04) {
    const frame = new Float32Array(FRAME_SAMPLES).fill(volume);
    for (let n = 0; n < count; n++) call.frame(frame);
  }
  const utterance = () => {
    frames(8);
    frames(26, 0);
  };
  return { call, states, transcribe, reply, speak, fail, frames, utterance };
}

it("finishes hands-free after a pause, shows exactly what was heard, and keeps listening", async () => {
  const { states, reply, utterance, frames } = setup();
  frames(7);
  frames(12, 0);
  expect(reply).not.toHaveBeenCalled();
  frames(6);
  frames(26, 0);
  await tick();
  expect(states.map((s) => s.phase)).toEqual([
    "Listening",
    "Transcribing",
    "Thinking",
    "Speaking",
    "Listening",
  ]);
  expect(states.at(-1)).toMatchObject({ heard: "What changed?", hasSpeech: false });
  utterance();
  await tick();
  expect(reply).toHaveBeenCalledTimes(2);
});

it("ignores silence, short bumps, empty recognition and duplicate manual or automatic endpoints", async () => {
  const { call, frames, transcribe, reply } = setup();
  frames(250, 0.001);
  frames(2);
  frames(80, 0);
  call.yourTurn();
  expect(transcribe).not.toHaveBeenCalled();
  transcribe.mockResolvedValueOnce("  ").mockResolvedValueOnce("...");
  for (let i = 0; i < 3; i++) {
    frames(6);
    call.yourTurn();
    call.yourTurn();
    frames(40, 0);
    await tick();
  }
  expect(transcribe).toHaveBeenCalledTimes(3);
  expect(reply).toHaveBeenCalledTimes(1);
});

it("transcribes a long thought in bounded continuations without sending at chunk boundaries", async () => {
  const { frames, transcribe, reply } = setup();
  transcribe.mockImplementation(async (pcm) => {
    expect(pcm.length).toBeLessThanOrEqual(30 * 16_000 * 4);
    return "chunk" + transcribe.mock.calls.length;
  });
  frames(20 * 95);
  await tick();
  expect(reply).not.toHaveBeenCalled();
  frames(26, 0);
  await tick();
  expect(transcribe).toHaveBeenCalledTimes(4);
  expect(reply.mock.calls.map(([text]) => text)).toEqual(["chunk1 chunk2 chunk3 chunk4"]);
});

it("accepts more speech during recognition, retries only failed PCM and never resends accepted text", async () => {
  const slow = Promise.withResolvers<string>();
  const { frames, call, utterance, states, transcribe, reply, speak } = setup();
  transcribe
    .mockReturnValueOnce(slow.promise)
    .mockRejectedValueOnce(new Error("busy"))
    .mockResolvedValueOnce("finish")
    .mockResolvedValueOnce("next");
  frames(20 * 31);
  frames(26, 0);
  utterance();
  slow.resolve("first");
  await tick();
  expect(states.at(-1)?.retry).toBe(true);
  expect(reply).not.toHaveBeenCalled();
  const failed = transcribe.mock.calls[1]![0];
  expect(failed.some(Boolean)).toBe(true);
  call.retry();
  call.retry();
  await tick();
  expect(transcribe.mock.calls[2]![0]).toBe(failed);
  expect(failed.some(Boolean)).toBe(false);
  expect(reply.mock.calls.map(([text]) => text)).toEqual(["first finish", "next"]);
  expect(speak).toHaveBeenCalledTimes(1);
});

it("cuts off speech on barge-in, admits a short yes from the reply and rejects stale playback", async () => {
  const playback = Promise.withResolvers<void>();
  const { utterance, frames, transcribe, speak, reply, states } = setup();
  speak.mockImplementationOnce((_text, _signal, start) => {
    start();
    return playback.promise;
  });
  utterance();
  await tick();
  expect(states.at(-1)?.phase).toBe("Speaking");
  transcribe.mockResolvedValueOnce("yes");
  frames(3);
  expect(speak.mock.calls[0]![1].aborted).toBe(true);
  playback.resolve();
  await tick();
  expect(states.at(-1)).toMatchObject({ phase: "Listening", hasSpeech: true });
  frames(26, 0);
  await tick();
  expect(reply.mock.calls[1]?.[0]).toBe("yes");
});

it("ignores loudspeaker echo, supports immediate manual interruption and stops only reply observation", async () => {
  const { call, utterance, transcribe, reply, speak } = setup();
  utterance();
  await tick();
  transcribe.mockResolvedValueOnce("Yes a few changes");
  utterance();
  await tick();
  expect(reply).toHaveBeenCalledTimes(1);
  const late = Promise.withResolvers<string>();
  reply.mockReturnValueOnce(late.promise);
  utterance();
  await tick();
  call.interrupt();
  expect(reply.mock.calls[1]?.[1].aborted).toBe(true);
  late.resolve("late reply");
  await tick();
  expect(speak).toHaveBeenCalledTimes(1);
});

it("releases unfinished and retry audio and prevents any late send after hang-up or revocation", async () => {
  for (const mode of ["hang-up", "revoked", "failure"]) {
    let allowed = true;
    const slow = Promise.withResolvers<string>();
    const { call, utterance, transcribe, reply } = setup({ allowed: () => allowed });
    transcribe.mockReturnValueOnce(slow.promise);
    utterance();
    if (mode === "failure") {
      slow.reject(new Error("failed"));
      await tick();
    }
    if (mode === "revoked") allowed = false;
    else call.close();
    slow.resolve("late");
    await tick();
    call.retry();
    expect(transcribe.mock.calls[0]![0].some(Boolean)).toBe(false);
    expect(transcribe.mock.calls[0]![1].aborted).toBe(true);
    expect(reply).not.toHaveBeenCalled();
  }
});

it("Enter applies only on the call surface, never inside text, controls, IME or another shortcut", () => {
  const target = new EventTarget();
  const key = {
    key: "Enter",
    target,
    defaultPrevented: false,
    isComposing: false,
    keyCode: 13,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
  };
  expect(isYourTurnKey(key, target)).toBe(true);
  for (const field of [
    "repeat",
    "defaultPrevented",
    "isComposing",
    "ctrlKey",
    "metaKey",
    "shiftKey",
    "altKey",
  ])
    expect(isYourTurnKey({ ...key, [field]: true }, target)).toBe(false);
  expect(isYourTurnKey({ ...key, keyCode: 229 }, target)).toBe(false);
  expect(isYourTurnKey({ ...key, target: new EventTarget() }, target)).toBe(false);
});

it("matches the exact voice submission, even behind other runs, never another thread or async update", () => {
  const target = { environmentId: EnvironmentId.make("mac"), threadId: ThreadId.make("open") };
  const id = MessageId.make("voice");
  const projection = {
    thread: { id: "open" },
    runs: [
      { id: "wanted", threadId: "open", userMessageId: id, status: "completed" },
      { id: "other", threadId: "open", userMessageId: "typed", status: "completed" },
    ],
    turnItems: [
      { type: "assistant_message", runId: "wanted", text: "mine" },
      { type: "assistant_message", runId: "wanted", text: "async", delivery: "async" },
      { type: "assistant_message", runId: "other", text: "wrong" },
    ],
  } as unknown as OrchestrationV2ThreadProjection;
  expect(voiceReply(projection, target, id)).toEqual({ reply: "mine" });
  expect(voiceReply(projection, target, MessageId.make("unrelated"))).toBeUndefined();
  expect(
    voiceReply(projection, { ...target, threadId: ThreadId.make("elsewhere") }, id),
  ).toBeUndefined();
});
