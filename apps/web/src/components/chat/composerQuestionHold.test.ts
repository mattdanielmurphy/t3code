import { expect, it } from "vite-plus/test";
import { resolveQuestionSend } from "./composerQuestionHold";

const optional = { id: "a", text: "Format?" };
const required = { id: "b", text: "Which one?", required: true };

it("holds the first send and sends on the second when only optional questions are open", () => {
  expect(resolveQuestionSend({ questions: [optional], answers: {}, held: false })).toEqual({
    kind: "hold",
  });
  expect(resolveQuestionSend({ questions: [optional], answers: {}, held: true })).toEqual({
    kind: "skip-and-send",
    skip: [optional],
  });
});

it("keeps holding while a required question is unanswered", () => {
  expect(resolveQuestionSend({ questions: [optional, required], answers: {}, held: true })).toEqual(
    { kind: "hold" },
  );
});

it("sends straight away once every question has an answer", () => {
  const answers = {
    a: { questionId: "a", selections: ["JSON"], text: "", skipped: false },
  };
  expect(resolveQuestionSend({ questions: [optional], answers, held: false })).toEqual({
    kind: "send",
  });
});
