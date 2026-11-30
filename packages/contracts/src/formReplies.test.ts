import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { ThreadQuestionsInput, ThreadQuestionAnswer } from "./formReplies.ts";
const decode = Schema.decodeUnknownSync(ThreadQuestionsInput);
const decodeAnswer = Schema.decodeUnknownSync(ThreadQuestionAnswer);

describe("reply form wire validation", () => {
  it("accepts free text questions and bounds options and payloads", () => {
    expect(decode({ questions: [{ id: "format", text: "Which format?" }] }).questions).toHaveLength(
      1,
    );
    for (const options of [
      [],
      [{ label: "One" }],
      Array.from({ length: 5 }, (_, index) => ({ label: String(index) })),
    ]) {
      expect(() =>
        decode({ questions: [{ id: "format", text: "Which format?", options }] }),
      ).toThrow();
    }
    expect(() => decode({ questions: [{ id: "format", text: "x".repeat(501) }] })).toThrow();
    expect(() =>
      decodeAnswer({
        questionId: "format",
        selections: [],
        text: "x".repeat(4001),
        skipped: false,
      }),
    ).toThrow();
  });
});
