import { describe, expect, it } from "vite-plus/test";
import {
  newThreadBriefPrompt,
  newThreadPath,
  handoffSeedText,
  isHandoffPrompt,
  parseNewThreadCommand,
} from "../newThreadContract.ts";

describe("/new", () => {
  it("parses an exact command and its optional multiline focus", () => {
    expect(parseNewThreadCommand("/new")).toEqual({ focus: "" });
    expect(parseNewThreadCommand(" /new focus on\nthe tests ")).toEqual({
      focus: "focus on\nthe tests",
    });
    for (const text of ["/newer", "please /new", "/new-focus"])
      expect(parseNewThreadCommand(text)).toBeNull();
  });

  it("marks its brief request so clients can fold that turn", () => {
    const prompt = newThreadBriefPrompt("", []);
    expect(isHandoffPrompt(prompt)).toBe(true);
    expect(isHandoffPrompt("Write a brief")).toBe(false);
  });

  it("seeds the fresh session with the brief and where the history lives", () => {
    const seed = handoffSeedText("thread-1", "# Topic\nNext: tests\n");
    expect(seed).toContain("# Topic\nNext: tests");
    expect(seed).toContain("t3_thread_read on thread thread-1");
  });

  it("asks the warm agent only when idle and runnable", () => {
    expect(newThreadPath({ busy: false, pendingRequest: false, runnable: true })).toEqual({
      path: "agent",
      reason: null,
    });
    expect(newThreadPath({ busy: true, pendingRequest: false, runnable: true })).toEqual({
      path: "history",
      reason: "busy",
    });
    expect(newThreadPath({ busy: true, pendingRequest: true, runnable: true })).toEqual({
      path: "history",
      reason: "pending-request",
    });
    expect(newThreadPath({ busy: false, pendingRequest: false, runnable: false })).toEqual({
      path: "history",
      reason: "provider-unavailable",
    });
  });

  it("keeps the focus and every earlier link in the brief request", () => {
    const prompt = newThreadBriefPrompt("Only the unresolved bug", [
      "[One](t3-thread://v1/one)",
      "[Two](t3-thread://v1/two)",
    ]);
    expect(prompt).toContain("Only the unresolved bug");
    expect(prompt).toContain("[One](t3-thread://v1/one)");
    expect(prompt).toContain("[Two](t3-thread://v1/two)");
    expect(prompt).toContain("40–120");
    expect(prompt).toContain("Do not perform any other work");
  });
});
