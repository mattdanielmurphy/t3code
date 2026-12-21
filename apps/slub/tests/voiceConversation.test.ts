import { expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type OrchestrationV2ThreadProjection as Projection,
} from "@t3tools/contracts";
import { voiceConversation } from "../voiceConversation";
import type { VoiceDecision, VoiceDecisionInput } from "../voiceDecisionContract";
import { VoiceReplyPieces } from "../threadVoiceReply";

function fixture(action: VoiceDecision["action"]) {
  const dispatch = vi.fn(async () => {});
  const stop = vi.fn(async () => {});
  const decide = vi.fn(async (_: VoiceDecisionInput): Promise<VoiceDecision | null> => ({
    action,
    answer: action === "direct" ? "Four." : "",
  }));
  const target = {
    threadId: ThreadId.make("current"),
    environmentId: EnvironmentId.make("here"),
    title: "Demo",
    runtimeMode: "approval-required",
    interactionMode: "plan",
  } as const;
  const active = { id: "currentRun", threadId: "current", status: "running", userMessageId: "old" };
  const projection = {
    thread: {
      id: target.threadId,
      projectId: "project",
      branch: "feature",
      modelSelection: { instanceId: "selected" },
      worktreePath: "/feature",
    },
    runs: [active],
    turnItems: [{ type: "user_message", text: "Try blue" }],
  } as unknown as Projection;
  const call = voiceConversation({
    target,
    decide,
    dispatch,
    stop,
    allowed: () => true,
    projection: () => projection,
    messageId: () => MessageId.make("voice"),
    threadId: () => ThreadId.make("worker"),
  });
  return { ...call, dispatch, stop, decide, active, target, signal: new AbortController().signal };
}

it("stops a named active task without sending a replacement message", async () => {
  const call = fixture("stop");
  await call.respond("Stop the task", call.signal);
  expect(call.stop).toHaveBeenCalledExactlyOnceWith("currentRun");
  expect(call.dispatch).not.toHaveBeenCalled();
});

it("reads ahead once, answers directly and remembers the exchange without dispatching", async () => {
  const call = fixture("direct");
  expect(await call.prepare("Two plus two?", call.signal)).toBe("ready");
  expect(await call.respond("Two plus two?", call.signal)).toEqual({ answer: "Four." });
  expect(call.decide).toHaveBeenCalledOnce();
  await call.respond("Double it.", call.signal);
  expect(call.decide.mock.calls[1]?.[0].recent).toContain("Voice: Four.");
  expect(call.dispatch).not.toHaveBeenCalled();
});

it("recalls the caller's actual words immediately, without a model call or thread dispatch", async () => {
  const call = fixture("direct");
  await call.respond("How much is twice two?", call.signal);
  call.decide.mockClear();
  expect(await call.prepare("What did I just say?", call.signal)).toBe("ready");
  expect(await call.respond("What did I just say?", call.signal)).toEqual({
    answer: "You said, “How much is twice two?”",
  });
  expect(call.decide).not.toHaveBeenCalled();
  expect(call.dispatch).not.toHaveBeenCalled();
});

it("treats Your Turn after a hold as an explicit end without blindly sending", async () => {
  const call = fixture("hold");
  expect(await call.prepare("The question is", call.signal)).toBe("hold");
  call.decide.mockResolvedValueOnce({ action: "direct", answer: "Which question?" });
  expect(await call.respond("The question is", call.signal)).toEqual({ answer: "Which question?" });
  expect(call.decide.mock.calls.map(([input]) => input.finished)).toEqual([false, true]);
  expect(call.dispatch).not.toHaveBeenCalled();
});

it("preserves a failed automatic decision for a fresh explicit retry", async () => {
  const call = fixture("thread");
  call.decide.mockRejectedValueOnce(new Error("Disconnected"));
  expect(await call.prepare("Do this", call.signal)).toBe("unavailable");
  expect(call.dispatch).not.toHaveBeenCalled();
  await call.respond("Do this", call.signal);
  expect(call.decide.mock.calls.map(([input]) => input.finished)).toEqual([false, true]);
  expect(call.dispatch).toHaveBeenCalledOnce();
});

it("does not dispatch incomplete, superseded, unavailable or stale decisions", async () => {
  const call = fixture("hold");
  expect(await call.prepare("First I need", call.signal)).toBe("hold");
  const answer = Promise.withResolvers<VoiceDecision>();
  call.decide.mockReturnValueOnce(answer.promise);
  const controller = new AbortController();
  const stale = call.respond("Stop the job", controller.signal);
  controller.abort();
  answer.resolve({ action: "interrupt", answer: "" });
  await expect(stale).rejects.toMatchObject({ name: "AbortError" });
  call.decide.mockResolvedValueOnce(null);
  await call.respond("do something", call.signal);
  call.decide.mockResolvedValueOnce({ action: "interrupt", answer: "" });
  await call.prepare("Stop that", call.signal);
  call.active.id = "unrelated";
  await call.respond("Stop that", call.signal);
  expect(call.dispatch).not.toHaveBeenCalled();
});

it.each([
  ["thread", "Investigate when ready", "queue"],
  ["steer", "Use green", "steer"],
  ["interrupt", "Stop that immediately and switch to staging", "restart"],
  ["interrupt", "Don't stop what you're doing", "steer"],
] as const)("delivers %s once for %s", async (action, text, mode) => {
  const call = fixture(action);
  await call.prepare(text, call.signal);
  expect(call.dispatch).not.toHaveBeenCalled();
  await call.respond(text, call.signal);
  expect(call.dispatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      dispatchMode: mode,
      threadId: "current",
      message: expect.objectContaining({ text }),
      ...(mode === "queue" ? {} : { targetRunId: "currentRun" }),
    }),
  );
});

it("launches independent work in the same project, leaving the original run alone", async () => {
  const call = fixture("parallel");
  expect(await call.respond("Research green", call.signal)).toEqual({
    threadId: "worker",
    messageId: "voice",
  });
  expect(call.dispatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      threadId: "worker",
      bootstrap: {
        createThread: expect.objectContaining({
          projectId: "project",
          branch: "feature",
          worktreePath: "/feature",
          runtimeMode: "approval-required",
          interactionMode: "plan",
          modelSelection: { instanceId: "selected" },
        }),
      },
      message: expect.objectContaining({ text: expect.stringContaining("Try blue") }),
    }),
  );
});

it("reads only new output after a steer joins an existing run", () => {
  const { target, active } = fixture("steer");
  const old = { type: "assistant_message", runId: active.id, text: "Old.", messageId: "reply1" };
  const projection = {
    thread: { id: target.threadId },
    runs: [active],
    turnItems: [
      old,
      { type: "user_message", runId: active.id, threadId: "current", messageId: "voice" },
      { ...old, text: "New.", messageId: "reply2" },
    ],
  } as unknown as Projection;
  const reader = new VoiceReplyPieces(projection.turnItems.slice(0, 1));
  expect(reader.read(projection, target, MessageId.make("voice")).pieces).toEqual(["New."]);
});
