import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { ThreadQuestion, ThreadQuestionsInput, ThreadQuestionAnswer } from "./formReplies.ts";
const decode = Schema.decodeUnknownSync(ThreadQuestionsInput);
const decodeAnswer = Schema.decodeUnknownSync(ThreadQuestionAnswer);
const decodeStored = Schema.decodeUnknownSync(ThreadQuestion);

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

  it("stores the asking run of a launched thread past its ninth run", () => {
    const threadId = `mcp:launch:${"0f".repeat(32)}`;
    for (const ordinal of [9, 10, 1000]) {
      const askedInRunId = `run:thread:${encodeURIComponent(threadId)}:ordinal:${ordinal}`;
      const question = { id: "inbox", text: "Which inbox?", askedInRunId };
      expect(decodeStored(question)).toEqual(question);
    }
    expect(() => decodeStored({ id: "x".repeat(101), text: "Which inbox?" })).toThrow();
  });
});
