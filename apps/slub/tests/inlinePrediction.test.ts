import { expect, it } from "vite-plus/test";
import { inlinePrediction, predictionHistory, unfinishedCompletion } from "../inlinePrediction";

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
  expect(inlinePrediction("Try another rehear", "Next rehearsal starts tomorrow.")).toBe("sal");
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
    expect(inlinePrediction(draft), draft).toBe(ending);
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

it("offers useful prefixes before five letters and follows context outside the starter phrases", () => {
  expect(inlinePrediction("We could open a new th")).toBe("read");
  expect(inlinePrediction("Look in the midd")).toBe("le of");
  expect(inlinePrediction("Please check the keyb")).toBe("oard");
  expect(inlinePrediction("That is faster compared ")).toBe("to");
  expect(inlinePrediction("It's quiet in the ")).not.toBe("meantime");
  expect(inlinePrediction("We should test the keyboard")).toBeNull();
  expect(inlinePrediction("Try the foobar again, then type foob")).toBe("ar");
});

it("offers early completions that match real continuations outside the starter phrases", () => {
  const prompts = [
    "Could we make the title a bit smaller without changing anything else",
    "Every time I click the button it opens another window",
    "What exactly is going on with that update",
    "How much longer do you think this will take",
    "She said she would be here in a few minutes",
    "Please put the search box back where it was before",
    "I should probably get some sleep before tomorrow morning",
    "Can you look through the last couple of messages and see what happened",
    "You mentioned earlier that there was a better way to do this",
    "We might have to look into that later",
    "I tried it again on my phone and nothing changed",
    "This keeps coming back even after I turn it off",
    "I have been waiting for the results all afternoon",
    "It takes forever to open the project when there are lots of files",
    "Is there anything I can do about the sound quality",
  ];
  let positions = 0;
  let offered = 0;
  let exact = 0;
  for (const message of prompts) {
    for (let i = 1; i < message.length; i++) {
      positions++;
      const suffix = inlinePrediction(message.slice(0, i));
      if (!suffix) continue;
      offered++;
      if (message.startsWith(suffix, i)) exact++;
    }
  }
  expect(offered / positions).toBeGreaterThan(0.35);
  expect(exact / offered).toBeGreaterThan(0.6);
});
