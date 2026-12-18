import { questionRunStamp, type ThreadQuestion } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  anchorQuestions,
  composeInlineReplyText,
  formatReactionsSection,
  placeQuestionsInMessage,
  paragraphExcerpt,
  splitParagraphs,
  type ParagraphReaction,
} from "./inlineReplies.ts";

describe("splitParagraphs", () => {
  it("splits on blank lines and keeps fenced code whole", () => {
    const text =
      "First line\nstill first\n\nSecond\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n- a\n- b";
    expect(splitParagraphs(text)).toEqual([
      "First line\nstill first",
      "Second",
      "```ts\nconst a = 1;\n\nconst b = 2;\n```",
      "- a\n- b",
    ]);
  });

  it("returns nothing for blank text", () => {
    expect(splitParagraphs("\n\n  \n")).toEqual([]);
  });
});

describe("reactions", () => {
  const reaction = (overrides: Partial<ParagraphReaction>): ParagraphReaction => ({
    messageId: "m1",
    paragraphIndex: 0,
    paragraph: "Use JSON for the export.",
    kind: "down",
    comment: "",
    ...overrides,
  });

  it("quotes each paragraph and says the reaction", () => {
    expect(
      formatReactionsSection([
        reaction({}),
        reaction({ paragraphIndex: 1, paragraph: "Ship on Friday.", kind: "why" }),
        reaction({
          paragraphIndex: 2,
          paragraph: "Drop the cache.",
          kind: "comment",
          comment: " keep it ",
        }),
        reaction({ paragraphIndex: 3, paragraph: "Ignored.", kind: "comment", comment: "  " }),
      ]),
    ).toBe(
      "## Reactions\n\n> Use JSON for the export.\n\n👎 I disagree.\n\n> Ship on Friday.\n\nWhy?\n\n> Drop the cache.\n\nkeep it",
    );
  });

  it("adds reactions after typed text, or sends them alone", () => {
    expect(composeInlineReplyText("thanks", [reaction({ kind: "why" })])).toBe(
      "thanks\n\n## Reactions\n\n> Use JSON for the export.\n\nWhy?",
    );
    expect(composeInlineReplyText("", [reaction({})])).toBe(
      "## Reactions\n\n> Use JSON for the export.\n\n👎 I disagree.",
    );
    expect(composeInlineReplyText("plain", [])).toBe("plain");
  });

  it("shortens long paragraphs at a word", () => {
    const long = `${"word ".repeat(100)}end`;
    const excerpt = paragraphExcerpt(long);
    expect(excerpt.length).toBeLessThanOrEqual(281);
    expect(excerpt.endsWith("word…")).toBe(true);
  });
});

describe("placeQuestionsInMessage", () => {
  const message =
    "We can export notes as one file.\n\n" +
    "JSON keeps titles and dates; Markdown is easier to read.\n\n" +
    "1. Build the export\n\n   Indented detail.\n\n2. Ship it\n\n" +
    "Then we roll it out to a small group.";
  const question = (id: string, text: string, after?: string): ThreadQuestion => ({
    id,
    text,
    ...(after ? { after } : {}),
  });

  it("puts each question right after its paragraph, cutting only between paragraphs", () => {
    const chunks = placeQuestionsInMessage(message, [
      question("format", "Which format: JSON or Markdown?", "titles and dates"),
      question("rollout", "How small should the rollout group be?"),
    ]);
    expect(chunks.map((chunk) => chunk.questions.map((q) => q.id))).toEqual([
      ["format"],
      ["rollout"],
    ]);
    expect(chunks[0]!.markdown).toBe(
      "We can export notes as one file.\n\nJSON keeps titles and dates; Markdown is easier to read.",
    );
    // Rejoined, the runs are the message again.
    expect(chunks.map((chunk) => chunk.markdown).join("\n\n")).toBe(message);
  });

  it("finds the paragraph by shared words when the agent gives no quote", () => {
    const chunks = placeQuestionsInMessage(message, [
      question("format", "Should the export keep titles and dates in JSON?"),
    ]);
    expect(chunks[0]!.markdown.endsWith("easier to read.")).toBe(true);
    expect(chunks[0]!.questions.map((q) => q.id)).toEqual(["format"]);
  });

  it("never cuts before an indented line, and sends unclear questions to the end", () => {
    const chunks = placeQuestionsInMessage(message, [
      question("step", "Anything else?", "Build the export"),
      question("vague", "Ok?"),
    ]);
    // "Build the export" is followed by its indented detail, so the cut waits for that.
    expect(chunks[0]!.markdown.endsWith("Indented detail.")).toBe(true);
    expect(chunks[0]!.questions.map((q) => q.id)).toEqual(["step"]);
    expect(chunks.at(-1)!.questions.map((q) => q.id)).toEqual(["vague"]);
    expect(chunks.at(-1)!.markdown.endsWith("small group.")).toBe(true);
  });

  it("keeps a message with no questions whole", () => {
    expect(placeQuestionsInMessage(message, [])).toEqual([{ markdown: message, questions: [] }]);
  });
});

describe("anchorQuestions", () => {
  const messages = [
    { id: "u1", role: "user", runId: null },
    { id: "a1", role: "assistant", runId: "r1" },
    { id: "a1b", role: "assistant", runId: "r1" },
    { id: "u2", role: "user", runId: null },
    { id: "a2", role: "assistant", runId: "r2" },
  ];

  it("puts a question in the last agent message of the run that asked it", () => {
    const anchored = anchorQuestions(messages, [
      { id: "q1", text: "First?", askedInRunId: "r1" },
      { id: "q2", text: "Second?", askedInRunId: "r2" },
    ]);
    expect(anchored.byMessageId.get("a1b")?.map((q) => q.id)).toEqual(["q1"]);
    expect(anchored.byMessageId.get("a2")?.map((q) => q.id)).toEqual(["q2"]);
    expect(anchored.trailing).toEqual([]);
  });

  it("puts unstamped questions in the newest agent message and waits for a run's first message", () => {
    const anchored = anchorQuestions(messages, [
      { id: "old", text: "Old server?" },
      { id: "live", text: "Still typing?", askedInRunId: "r3" },
    ]);
    expect(anchored.byMessageId.get("a2")?.map((q) => q.id)).toEqual(["old"]);
    expect(anchored.trailing.map((q) => q.id)).toEqual(["live"]);
  });

  it("matches a launched thread's long run ids by their stored stamp", () => {
    const runId = (ordinal: number) =>
      `run:thread:${encodeURIComponent(`mcp:launch:${"0f".repeat(32)}`)}:ordinal:${ordinal}`;
    const anchored = anchorQuestions(
      [
        { id: "a9", role: "assistant", runId: runId(9) },
        { id: "a10", role: "assistant", runId: runId(10) },
        { id: "a110", role: "assistant", runId: runId(110) },
      ],
      [9, 10, 110].map((ordinal) => ({
        id: `q${ordinal}`,
        text: "Which inbox?",
        askedInRunId: questionRunStamp(runId(ordinal)),
      })),
    );
    expect(anchored.byMessageId.get("a9")?.map((q) => q.id)).toEqual(["q9"]);
    expect(anchored.byMessageId.get("a10")?.map((q) => q.id)).toEqual(["q10"]);
    expect(anchored.byMessageId.get("a110")?.map((q) => q.id)).toEqual(["q110"]);
  });
});
