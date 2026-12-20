import { expect, it } from "vite-plus/test";
import {
  inlinePrediction,
  predictionHistory,
  sentWord,
  unfinishedCompletion,
} from "../inlinePrediction";

it("finishes sentences from the caret, including after a partial word", () => {
  expect(inlinePrediction("Can you take a lo")).toBe("ok at this?");
  expect(inlinePrediction("Please let me know ")).toBe("when it's done.");
  expect(inlinePrediction("Also, I’m not su")).toBe("re what you mean by that.");
});

it("prefers this thread's recent human phrasing and backs off to the longest match", () => {
  const history = predictionHistory([
    { message: { role: "user", text: "Please let me know about the build." } },
    { message: { role: "user", text: "Please let me know about the rehearsal." } },
    { message: { role: "assistant", text: "Please let me know about the deployment." } },
    {
      message: { role: "user", createdBy: "agent", text: "Please let me know about the meeting." },
    },
  ]);
  expect(inlinePrediction("Yes please let me kn", history)).toBe("ow about the rehearsal.");
  expect(inlinePrediction("Please let me know about the reh")).toBeNull();
});

it("leaves empty drafts, menu triggers, commands and identifiers alone", () => {
  for (const text of [
    "",
    "Can",
    "/new can you",
    "can you @someone",
    "fix #header",
    "`tests",
    "abc xyz",
  ]) {
    expect(inlinePrediction(text)).toBeNull();
  }
  expect(inlinePrediction("Send this ", "Send this https://example.test/")).toBeNull();
});

it("does not turn a weak one-word match into an unrelated sentence", () => {
  expect(inlinePrediction("My desktop ")).toBeNull();
  expect(inlinePrediction("Try another rehear", "Next rehearsal starts tomorrow.")).toBeNull();
});

it("shares contraction evidence with Enter, including straight and curly apostrophes", () => {
  for (const [draft, ending] of [
    [
      "It's really bad compared to Cotypist. Not nearly enough completions; too slow, and the completions aren",
      "'t",
    ],
    ["They aren'", "t"],
    ["I wasn’", "t"],
    ["I really don", "'t"],
    ["it couldn", "'t"],
    ["You’r", "e"],
    ["We'v", "e"],
    ["I’l", "l"],
    ["I'", "m"],
    ["It doesn", "'t"],
  ] as const) {
    expect(inlinePrediction(draft), draft).toBeNull();
    expect(unfinishedCompletion(draft + " "), draft).toBe(true);
    expect(unfinishedCompletion(draft + ending), draft).toBe(false);
  }
});

it("holds a cut-off word without holding finished words, options, commands, or identifiers", () => {
  expect(unfinishedCompletion("Can you take a lo")).toBe(true);
  expect(unfinishedCompletion("Check the keybo")).toBe(true);
  expect(unfinishedCompletion("Check the sett")).toBe(true);
  for (const draft of [
    "We won",
    "Yes I can",
    "I’m done",
    "I wasn't done my sentence there",
    "The completions aren't great",
    "I like the keyboard",
    "Can you take a look",
    "A",
    "/new they aren",
    "See https://example.test/aren",
    "test_aren",
    "ask Don",
    "see `aren`",
    "Try #aren",
    "They are",
    "They aren't",
    "That's fine",
  ])
    expect(unfinishedCompletion(draft), draft).toBe(false);
});

it("never asks a fast typist to accept a lone word ending", () => {
  for (const value of [
    "Please check the keyb",
    "That is faster compared ",
    "We could open a new th",
    "Look in the midd",
    "We should test the keyboard",
    "Try the foobar again, then type foob",
  ])
    expect(inlinePrediction(value), value).toBeNull();
});

it("finishes a new sentence from an earlier human message, including the punctuation", () => {
  const history = "Could you make the sidebar stick to the top when I scroll?";
  const draft = "Could you make the sidebar st";
  expect(inlinePrediction(draft, history)).toBe("ick to the top when I scroll?");
  const longer =
    "Could you make the sidebar stay open while I type, even when I move the cursor to the other side of the screen and back again?";
  expect(inlinePrediction("Could you make the sidebar stay", longer)).toBe(
    longer.slice("Could you make the sidebar stay".length),
  );
  expect(sentWord("The Slubbit.", "I use Slubbit")).toBe("slubbit");
  expect(sentWord("Try riverkit", "I like RiverKit")).toBe("RiverKit");
  expect(sentWord("Try riverkit", "See `RiverKit`")).toBe("riverkit");
  expect(sentWord("Try riverkit", "See RIVERKIT")).toBe("riverkit");
  expect(sentWord("An absoltute", "absolute")).toBeUndefined();
});
