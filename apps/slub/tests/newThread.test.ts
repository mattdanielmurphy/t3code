import { describe, expect, it } from "vite-plus/test";
import {
  newThreadBriefPrompt,
  newThreadPath,
  newThreadTitle,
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

  it("starts a numbered chain and takes its topic from the first heading", () => {
    expect(newThreadTitle("Composer cleanup", "\n# Finish mobile\nDetails")).toBe(
      "Composer cleanup 2 · Finish mobile",
    );
  });

  it("keeps the chain name and increments only the leading chain number", () => {
    expect(newThreadTitle("Composer 9 · Part 2", "## Verify /new")).toBe(
      "Composer 10 · Verify /new",
    );
    expect(newThreadTitle("Release 2026", "Verify")).toBe("Release 2026 2 · Verify");
    expect(newThreadTitle("", "")).toBe("Thread 2 · Continue");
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
