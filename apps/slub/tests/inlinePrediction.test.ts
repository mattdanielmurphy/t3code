import { expect, it } from "vite-plus/test";
import { inlinePrediction, predictionHistory } from "../inlinePrediction";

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
