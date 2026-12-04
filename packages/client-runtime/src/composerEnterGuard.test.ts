import { describe, expect, it } from "vite-plus/test";
import {
  ENTER_GUARD_CHORD_WINDOW_MS,
  classifyEnterSlip,
  createEnterChordTracker,
  decideEnterGuard,
} from "./composerEnterGuard.ts";

describe("classifyEnterSlip", () => {
  it.each([
    ["A", "lone-letter"],
    ["x", "lone-letter"],
    ["can you give me a", "dangling-word"],
    ["fix the bug and", "dangling-word"],
    ["Let's look at THE", "dangling-word"],
    ["first check the logs,", "dangling-end"],
    ["here is the list:", "dangling-end"],
    ["open the thing —", "dangling-end"],
    ["try this one (", "dangling-end"],
  ])("holds %j as %s", (text, kind) => {
    expect(classifyEnterSlip(text)).toBe(kind);
  });

  it.each([
    "",
    "ok",
    "sounds good",
    "yes and",
    "Build the library in look A",
    "pick option B",
    "do the thing --",
    "go from a -> b ->",
    "nice one :)",
    "call the helper()",
    "see https://example.com/a/",
    "/compact the",
    "```\nfoo and",
    "this is finished.",
    "what about the docs?",
  ])("sends %j", (text) => {
    expect(classifyEnterSlip(text)).toBeNull();
  });
});

describe("decideEnterGuard", () => {
  it("holds an unfinished message, then sends the same text on the second Enter", () => {
    expect(decideEnterGuard({ text: "fix it and", heldText: null, chord: false })).toEqual({
      action: "hold",
      reason: "unfinished",
    });
    expect(decideEnterGuard({ text: "fix it and ", heldText: "fix it and", chord: true })).toEqual({
      action: "send",
      confirmed: true,
    });
  });

  it("holds a chord even on finished text, and re-holds when the text changed", () => {
    expect(decideEnterGuard({ text: "looks good", heldText: null, chord: true })).toEqual({
      action: "hold",
      reason: "chord",
    });
    expect(
      decideEnterGuard({ text: "fix it and then", heldText: "fix it and", chord: true }),
    ).toEqual({ action: "hold", reason: "chord" });
  });

  it("never holds a slash command", () => {
    expect(decideEnterGuard({ text: "/review the", heldText: null, chord: true })).toEqual({
      action: "send",
      confirmed: false,
    });
  });
});

describe("createEnterChordTracker", () => {
  it("sees a typing key pressed with Enter until it is released", () => {
    const tracker = createEnterChordTracker();
    tracker.keyDown({ key: "d", timeStamp: 100 });
    expect(tracker.heldAt(120)).toBe(true);
    tracker.keyUp({ key: "D", timeStamp: 125 });
    expect(tracker.heldAt(130)).toBe(false);
  });

  it("lets normal typing roll over into Enter", () => {
    const tracker = createEnterChordTracker();
    // The last letter is still down, but it went down a beat before Enter: not a slip.
    tracker.keyDown({ key: "s", timeStamp: 1000 });
    expect(tracker.heldAt(1000 + ENTER_GUARD_CHORD_WINDOW_MS)).toBe(true);
    expect(tracker.heldAt(1001 + ENTER_GUARD_CHORD_WINDOW_MS)).toBe(false);
    expect(tracker.heldAt(1080)).toBe(false);
  });

  it("ignores modifiers, shortcuts, stale keys, and keys stuck under ⌘", () => {
    const tracker = createEnterChordTracker();
    tracker.keyDown({ key: "Shift", timeStamp: 0 });
    tracker.keyDown({ key: "a", timeStamp: 0, metaKey: true });
    expect(tracker.heldAt(10)).toBe(false);
    tracker.keyDown({ key: "k", timeStamp: 0 });
    expect(tracker.heldAt(1000)).toBe(false);
    tracker.keyDown({ key: "k", timeStamp: 2000 });
    tracker.keyUp({ key: "Meta", timeStamp: 2010 });
    expect(tracker.heldAt(2020)).toBe(false);
  });

  it("counts a typing key right after Enter as a chord only inside the window", () => {
    const tracker = createEnterChordTracker();
    expect(
      tracker.isChordAfter({ key: "j", timeStamp: 1000 + ENTER_GUARD_CHORD_WINDOW_MS }, 1000),
    ).toBe(true);
    expect(
      tracker.isChordAfter({ key: "j", timeStamp: 1001 + ENTER_GUARD_CHORD_WINDOW_MS }, 1000),
    ).toBe(false);
    expect(tracker.isChordAfter({ key: "Shift", timeStamp: 1001 }, 1000)).toBe(false);
  });
});
