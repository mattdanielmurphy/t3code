import { describe, expect, it } from "vite-plus/test";

import {
  anchorQuestions,
  composeInlineReplyText,
  formatReactionsSection,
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
    kind: "up",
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
      "## Reactions\n\n> Use JSON for the export.\n\n👍\n\n> Ship on Friday.\n\nWhy?\n\n> Drop the cache.\n\nkeep it",
    );
  });

  it("adds reactions after typed text, or sends them alone", () => {
    expect(composeInlineReplyText("thanks", [reaction({ kind: "down" })])).toBe(
      "thanks\n\n## Reactions\n\n> Use JSON for the export.\n\n👎",
    );
    expect(composeInlineReplyText("", [reaction({})])).toBe(
      "## Reactions\n\n> Use JSON for the export.\n\n👍",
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
});
