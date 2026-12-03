import { expect, it } from "vite-plus/test";
import { resolveQuestionSend, skippedQuestionAnswer } from "./composerQuestionHold.ts";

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

it("accepts text or explicit skips while holding whitespace-only answers", () => {
  const answer = { questionId: optional.id, selections: [], text: "  ", skipped: false };
  expect(
    resolveQuestionSend({ questions: [optional], answers: { a: answer }, held: false }),
  ).toEqual({ kind: "hold" });
  expect(
    resolveQuestionSend({
      questions: [optional],
      answers: { a: { ...answer, text: "Use YAML" } },
      held: false,
    }),
  ).toEqual({ kind: "send" });
  expect(
    resolveQuestionSend({
      questions: [optional],
      answers: { a: skippedQuestionAnswer(optional) },
      held: false,
    }),
  ).toEqual({ kind: "send" });
});

it("skips only unanswered optional questions after the hold", () => {
  const questions = [required, optional, { id: "c", text: "Anything else?" }];
  const answers = {
    b: { questionId: required.id, selections: [], text: "Use the first", skipped: false },
    c: skippedQuestionAnswer(questions[2]!),
  };
  expect(resolveQuestionSend({ questions, answers, held: true })).toEqual({
    kind: "skip-and-send",
    skip: [optional],
  });
  expect(resolveQuestionSend({ questions: [], answers, held: false })).toEqual({ kind: "send" });
});
