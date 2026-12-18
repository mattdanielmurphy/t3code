import { expect, it } from "vite-plus/test";
import { addThreadQuestions, resolveThreadQuestions } from "./formReplies.ts";

const format = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON" }, { label: "CSV" }],
};
const answer = { questionId: "format", selections: ["JSON"], text: "", skipped: false };

it("accumulates questions and keeps retries from replacing an unanswered decision", () => {
  const open = addThreadQuestions([format], [{ id: "style", text: "Which style?" }]);
  expect(open).toHaveLength(2);
  expect(addThreadQuestions(open, [format])).toEqual(open);
  expect(() => addThreadQuestions(open, [{ ...format, text: "Different?" }])).toThrow(
    /"format" is already open/,
  );
  expect(resolveThreadQuestions(open, [answer])).toEqual({
    openQuestions: [{ id: "style", text: "Which style?" }],
    section: "## Answers\n\n> Which format?\n\nJSON",
  });
});

it("gates required answers, validates choices, and records skips and Other text", () => {
  const required = { ...format, required: true };
  expect(resolveThreadQuestions([required], [])).toEqual({
    openQuestions: [required],
    section: "",
  });
  expect(() =>
    resolveThreadQuestions([required], [{ ...answer, selections: [], skipped: true }]),
  ).toThrow(/can't be skipped/);
  expect(() => resolveThreadQuestions([format], [{ ...answer, selections: ["XML"] }])).toThrow(
    /options/,
  );
  expect(() =>
    resolveThreadQuestions([format], [{ ...answer, selections: ["JSON", "CSV"] }]),
  ).toThrow(/options/);
  expect(() => resolveThreadQuestions([format], [answer, answer])).toThrow(/once/);
  expect(() => resolveThreadQuestions([], [answer])).toThrow(/another device/);
  expect(
    resolveThreadQuestions([required], [{ ...answer, selections: [], text: "XML" }]).section,
  ).toContain("XML");
  expect(
    resolveThreadQuestions([format], [{ ...answer, selections: [], skipped: true }]).section,
  ).toContain("Skipped");
});

it("stamps the asking run, ignores an agent's own stamp, and keeps the first run on retry", () => {
  const first = addThreadQuestions([], [{ ...format, askedInRunId: "agent-made" }], "run-1");
  expect(first).toEqual([{ ...format, askedInRunId: "run-1" }]);
  expect(addThreadQuestions(first, [format], "run-2")).toEqual(first);
  expect(addThreadQuestions([], [format])).toEqual([format]);
});
