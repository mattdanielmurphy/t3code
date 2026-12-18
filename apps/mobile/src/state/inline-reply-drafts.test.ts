import type { ThreadQuestion } from "@t3tools/contracts";
import { composeInlineReplyText } from "@t3tools/client-runtime/inline-replies";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  beginInlineReplySend,
  getInlineReplyDraft,
  inlineReplyHasContent,
  isInlineReplyHeld,
  removeParagraphReaction,
  resetInlineReplyDraftsForTest,
  setInlineQuestionAnswer,
  setParagraphReaction,
} from "./inline-reply-drafts";

const THREAD = "env:thread";
const format: ThreadQuestion = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON" }, { label: "YAML" }],
};
const name: ThreadQuestion = { id: "name", text: "What should it be called?" };
const required: ThreadQuestion = { id: "target", text: "Which target?", required: true };

const answer = (questionId: string, text: string, selections: string[] = []) => ({
  questionId,
  selections,
  text,
  skipped: false,
});

const reaction = (paragraphIndex: number, kind: "down" | "why" | "comment", comment = "") => ({
  messageId: "assistant-1",
  paragraphIndex,
  paragraph: `Paragraph ${paragraphIndex} of the plan.`,
  kind,
  comment,
});

afterEach(() => resetInlineReplyDraftsForTest());

describe("one send carries everything collected in the thread", () => {
  it("collects answers and reactions, then sends them together and clears the thread at once", () => {
    setInlineQuestionAnswer(THREAD, answer("format", "", ["YAML"]));
    setInlineQuestionAnswer(THREAD, answer("name", "inline-replies"));
    setParagraphReaction(THREAD, reaction(0, "down"));
    setParagraphReaction(THREAD, reaction(2, "why"));
    expect(inlineReplyHasContent(getInlineReplyDraft(THREAD), [format, name])).toBe(true);

    const start = beginInlineReplySend(THREAD, [format, name]);
    if (start.kind !== "send") throw new Error("expected a send");
    expect(start.submission.questionAnswers).toEqual([
      answer("format", "", ["YAML"]),
      answer("name", "inline-replies"),
    ]);
    expect(start.submission.reactions.map((entry) => entry.kind)).toEqual(["down", "why"]);
    // Optimistic: the thread shows nothing pending while the send is in flight.
    expect(getInlineReplyDraft(THREAD)).toEqual({ answers: {}, reactions: [], heldFor: null });

    const text = composeInlineReplyText("Looks good", start.submission.reactions);
    expect(text).toBe(
      [
        "Looks good",
        "",
        "## Reactions",
        "",
        "> Paragraph 0 of the plan.",
        "",
        "👎 I disagree.",
        "",
        "> Paragraph 2 of the plan.",
        "",
        "Why?",
      ].join("\n"),
    );
  });

  it("puts answers and reactions back exactly as they were when the send fails, once", () => {
    setInlineQuestionAnswer(THREAD, answer("name", "draft name"));
    setParagraphReaction(THREAD, reaction(1, "comment", "Use a table here"));
    const before = getInlineReplyDraft(THREAD);
    const start = beginInlineReplySend(THREAD, [name]);
    if (start.kind !== "send") throw new Error("expected a send");
    start.submission.restore();
    expect(getInlineReplyDraft(THREAD)).toEqual(before);
    // A second failure report doesn't duplicate anything.
    start.submission.restore();
    expect(getInlineReplyDraft(THREAD).reactions).toHaveLength(1);
  });

  it("keeps what you added during a failed send when it restores", () => {
    setParagraphReaction(THREAD, reaction(0, "down"));
    const start = beginInlineReplySend(THREAD, []);
    if (start.kind !== "send") throw new Error("expected a send");
    setParagraphReaction(THREAD, reaction(0, "down"));
    setParagraphReaction(THREAD, reaction(3, "why"));
    start.submission.restore();
    expect(
      getInlineReplyDraft(THREAD).reactions.map((entry) => [entry.paragraphIndex, entry.kind]),
    ).toEqual([
      [0, "down"],
      [3, "why"],
    ]);
  });

  it("sends reactions with an empty composer and no questions", () => {
    setParagraphReaction(THREAD, reaction(0, "down"));
    const start = beginInlineReplySend(THREAD, []);
    if (start.kind !== "send") throw new Error("expected a send");
    expect(composeInlineReplyText("", start.submission.reactions)).toMatch(/^## Reactions/);
  });
});

describe("paragraph reactions", () => {
  it("keeps one reaction per paragraph and removes it on tap", () => {
    setParagraphReaction(THREAD, reaction(0, "down"));
    setParagraphReaction(THREAD, reaction(0, "down"));
    setParagraphReaction(THREAD, reaction(1, "why"));
    expect(getInlineReplyDraft(THREAD).reactions.map((entry) => entry.kind)).toEqual([
      "down",
      "why",
    ]);
    removeParagraphReaction(THREAD, { messageId: "assistant-1", paragraphIndex: 0 });
    expect(getInlineReplyDraft(THREAD).reactions.map((entry) => entry.kind)).toEqual(["why"]);
  });

  it("doesn't send a comment you haven't typed yet", () => {
    setParagraphReaction(THREAD, reaction(0, "comment"));
    expect(inlineReplyHasContent(getInlineReplyDraft(THREAD), [])).toBe(false);
    const start = beginInlineReplySend(THREAD, []);
    if (start.kind !== "send") throw new Error("expected a send");
    expect(start.submission.reactions).toEqual([]);
  });
});

describe("open questions hold the first send", () => {
  it("holds once, then skips the optional questions you left blank", () => {
    setInlineQuestionAnswer(THREAD, answer("name", "kept"));
    expect(beginInlineReplySend(THREAD, [format, name]).kind).toBe("hold");
    expect(isInlineReplyHeld(getInlineReplyDraft(THREAD), [format, name])).toBe(true);
    // Holding never drops what you already answered.
    expect(getInlineReplyDraft(THREAD).answers.name).toEqual(answer("name", "kept"));

    const start = beginInlineReplySend(THREAD, [format, name]);
    if (start.kind !== "send") throw new Error("expected a send");
    expect(start.submission.questionAnswers).toEqual([
      { questionId: "format", selections: [], text: "", skipped: true },
      answer("name", "kept"),
    ]);
  });

  it("keeps holding while a required question is unanswered", () => {
    expect(beginInlineReplySend(THREAD, [required]).kind).toBe("hold");
    expect(beginInlineReplySend(THREAD, [required]).kind).toBe("hold");
    setInlineQuestionAnswer(THREAD, answer("target", "iPhone"));
    expect(beginInlineReplySend(THREAD, [required]).kind).toBe("send");
  });

  it("sends a question you skipped without holding", () => {
    setInlineQuestionAnswer(THREAD, {
      questionId: "format",
      selections: [],
      text: "",
      skipped: true,
    });
    const start = beginInlineReplySend(THREAD, [format]);
    expect(start.kind).toBe("send");
  });

  it("releases a hold when the agent's questions change", () => {
    expect(beginInlineReplySend(THREAD, [format]).kind).toBe("hold");
    expect(isInlineReplyHeld(getInlineReplyDraft(THREAD), [format, name])).toBe(false);
    expect(beginInlineReplySend(THREAD, [format, name]).kind).toBe("hold");
  });

  it("ignores answers to questions that are no longer open", () => {
    setInlineQuestionAnswer(THREAD, answer("gone", "old"));
    expect(inlineReplyHasContent(getInlineReplyDraft(THREAD), [format])).toBe(false);
    setInlineQuestionAnswer(THREAD, answer("format", "TOML"));
    const start = beginInlineReplySend(THREAD, [format]);
    if (start.kind !== "send") throw new Error("expected a send");
    expect(start.submission.questionAnswers).toEqual([answer("format", "TOML")]);
  });
});
