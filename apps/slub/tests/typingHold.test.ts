import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_TYPING_HOLD_TIMINGS,
  enterTypingHold,
  foldTypingHoldParts,
  readTypingHold,
  releaseTypingHold,
  setTypingHoldTimingsForTests,
  typingHoldDueAt,
  type ComposerActivity,
  type TypingHoldPart,
} from "../typingHold";

type Context = { readonly version: 1; readonly records: ReadonlyArray<string> };
type Part = TypingHoldPart<string, Context>;

function fakeComposer() {
  let content = false;
  const listeners = new Set<() => void>();
  const activity: ComposerActivity = {
    hasContent: () => content,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    activity,
    type(hasContent = true) {
      content = hasContent;
      for (const listener of listeners) listener();
    },
    listenerCount: () => listeners.size,
  };
}

const part = (id: string, text: string, extra: Partial<Part> = {}): Part => ({
  messageId: id,
  text,
  attachments: [],
  context: undefined,
  ...extra,
});

const noop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  setTypingHoldTimingsForTests({ graceMs: 1_000, typingIdleMs: 4_000, maxMs: 30_000 });
});
afterEach(() => {
  vi.useRealTimers();
  setTypingHoldTimingsForTests();
});

describe("typingHoldDueAt", () => {
  it("waits the grace period with an empty composer and longer while text is in it", () => {
    const t = DEFAULT_TYPING_HOLD_TIMINGS;
    expect(typingHoldDueAt({ startedAt: 0, lastActivityAt: 0, composerHasContent: false }, t)).toBe(
      t.graceMs,
    );
    expect(
      typingHoldDueAt({ startedAt: 0, lastActivityAt: 500, composerHasContent: true }, t),
    ).toBe(500 + t.typingIdleMs);
    expect(
      typingHoldDueAt({ startedAt: 0, lastActivityAt: t.maxMs, composerHasContent: true }, t),
    ).toBe(t.maxMs);
  });
});

describe("enterTypingHold", () => {
  it("sends after the grace period when nobody types", async () => {
    const composer = fakeComposer();
    const pause = vi.fn();
    const resume = vi.fn();
    const entry = enterTypingHold({
      threadKey: "quiet",
      foldable: true,
      part: part("m1", "hello"),
      activity: composer.activity,
      pause,
      resume,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(pause).toHaveBeenCalledOnce();
    expect(readTypingHold("quiet")).toEqual({ messageCount: 1, typing: false });
    await vi.advanceTimersByTimeAsync(999);
    expect(resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const lead = await entry;
    expect(lead.kind).toBe("lead");
    expect(resume).toHaveBeenCalledOnce();
    expect(readTypingHold("quiet")).toBeNull();
    expect(composer.listenerCount()).toBe(0);
    if (lead.kind === "lead") lead.settle("ok");
  });

  it("keeps waiting while the user types and folds what they send into one message", async () => {
    const composer = fakeComposer();
    const leading = enterTypingHold<string, Context, string>({
      threadKey: "typing",
      foldable: true,
      part: part("m1", "fix the header"),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    });
    await vi.advanceTimersByTimeAsync(500);
    composer.type();
    expect(readTypingHold("typing")?.typing).toBe(true);
    // Past the grace period, but text is still being written.
    await vi.advanceTimersByTimeAsync(3_000);
    composer.type();
    await vi.advanceTimersByTimeAsync(3_000);
    // Sending clears the composer, then the send joins the hold.
    composer.type(false);
    const following = await enterTypingHold<string, Context, string>({
      threadKey: "typing",
      foldable: true,
      part: part("m2", "and the footer", { attachments: ["img"] }),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    });
    expect(following.kind).toBe("follow");
    expect(readTypingHold("typing")).toEqual({ messageCount: 2, typing: false });
    await vi.advanceTimersByTimeAsync(1_000);
    const lead = await leading;
    if (lead.kind !== "lead") throw new Error("expected the first send to lead");
    expect(lead.followers.map((follower) => follower.messageId)).toEqual(["m2"]);
    const folded = foldTypingHoldParts(part("m1", "fix the header"), lead.followers, "x");
    expect(folded.text).toBe("fix the header\n\nand the footer");
    expect(folded.attachments).toEqual(["img"]);
    lead.settle("sent");
    if (following.kind === "follow") await expect(following.outcome).resolves.toBe("sent");
  });

  it("sends anyway once the user stops typing with text left in the composer", async () => {
    const composer = fakeComposer();
    const entry = enterTypingHold({
      threadKey: "paused",
      foldable: true,
      part: part("m1", "one"),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    });
    composer.type();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(readTypingHold("paused")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect((await entry).kind).toBe("lead");
  });

  it("Send now lets the message go at once", async () => {
    const composer = fakeComposer();
    const entry = enterTypingHold({
      threadKey: "now",
      foldable: true,
      part: part("m1", "one"),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    });
    composer.type();
    releaseTypingHold("now");
    expect((await entry).kind).toBe("lead");
  });

  it("a send that cannot join releases the waiting message and goes after it", async () => {
    const composer = fakeComposer();
    const order: string[] = [];
    const leading = enterTypingHold<string, Context, string>({
      threadKey: "order",
      foldable: true,
      part: part("m1", "one"),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    }).then((entry) => {
      order.push("lead released");
      return entry;
    });
    composer.type();
    const other = enterTypingHold<string, Context, string>({
      threadKey: "order",
      foldable: false,
      part: part("m2", "/compact"),
      activity: composer.activity,
      pause: noop,
      resume: noop,
    }).then((entry) => {
      order.push("other may send");
      return entry;
    });
    const lead = await leading;
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["lead released"]);
    if (lead.kind === "lead") lead.settle("sent");
    expect((await other).kind).toBe("none");
    expect(order).toEqual(["lead released", "other may send"]);
  });

  it("does not hold a send that cannot join when nothing waits", async () => {
    const composer = fakeComposer();
    const pause = vi.fn();
    const entry = await enterTypingHold({
      threadKey: "plain",
      foldable: false,
      part: part("m1", "steer"),
      activity: composer.activity,
      pause,
      resume: noop,
    });
    expect(entry.kind).toBe("none");
    expect(pause).not.toHaveBeenCalled();
  });
});

describe("foldTypingHoldParts", () => {
  it("joins contexts' records and drops empty texts of attachment-only messages", () => {
    const folded = foldTypingHoldParts<string, Context>(
      part("m1", "look", { attachments: ["a"], context: { version: 1, records: ["r1"] } }),
      [part("m2", "", { attachments: ["b"], context: { version: 1, records: ["r2"] } })],
      "fallback",
    );
    expect(folded).toEqual({
      text: "look",
      attachments: ["a", "b"],
      context: { version: 1, records: ["r1", "r2"] },
    });
  });

  it("sends a lone message unchanged", () => {
    const lead = part("m1", "", { attachments: ["a"] });
    expect(foldTypingHoldParts(lead, [], "See attached")).toEqual({
      text: "See attached",
      attachments: ["a"],
      context: undefined,
    });
  });
});
