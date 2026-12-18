import { expect, it } from "vite-plus/test";
import answerFieldSource from "../mobile/ComposerAnswerField.tsx?raw";
import answerHelpersSource from "../mobile/answerField.ts?raw";
import {
  ANSWER_FIELD_MAX_LINES,
  ANSWER_REVEAL_MARGIN,
  answerFieldHeight,
  answerFieldInset,
  answerOwnerKey,
  answerRevealScroll,
  clampAnswer,
} from "../mobile/answerField";
import { auditedSource } from "../scripts/stageUpstream";

const card = auditedSource("apps/mobile/src/features/threads/ThreadQuestionsCard.tsx");

it("rests at the old field's height, grows line by line and stops at the composer's four", () => {
  const line = 22;
  const padding = 2 * answerFieldInset(line);
  expect(answerFieldHeight(0, line)).toBe(52);
  expect(answerFieldHeight(line, line)).toBe(52);
  expect(answerFieldHeight(line * 2, line)).toBe(line * 2 + padding);
  expect(answerFieldHeight(line * 3 + 0.4, line)).toBe(line * 3 + 1 + padding);
  expect(answerFieldHeight(line * 12, line)).toBe(line * ANSWER_FIELD_MAX_LINES + padding);
  // Large accessibility text still keeps some padding around its one line.
  expect(answerFieldInset(48)).toBe(8);
});

it("caps an answer at the reply limit and keeps fields apart across threads", () => {
  expect(clampAnswer("abcdef", 4)).toBe("abcd");
  expect(clampAnswer("abc", 4)).toBe("abc");
  expect(clampAnswer("abc", undefined)).toBe("abc");
  expect(answerOwnerKey("env:a", "format")).not.toBe(answerOwnerKey("env:b", "format"));
  expect(answerOwnerKey(undefined, "format")).toBe(answerOwnerKey(undefined, "format"));
});

it("scrolls a focused answer into the room between the header and the keyboard", () => {
  // iPhone-sized: header ends at 113, keyboard and composer cover everything below 480.
  const room = { top: 113, bottom: 480 };
  const margin = ANSWER_REVEAL_MARGIN;
  // Already in the room: no scroll, so chat scrolling is left alone.
  expect(answerRevealScroll({ top: 300, bottom: 352 }, room)).toBe(0);
  // Behind the keyboard: the content moves up until the field clears the composer.
  expect(answerRevealScroll({ top: 600, bottom: 652 }, room)).toBe(652 - (480 - margin));
  // Under the header: the content moves down until the field clears the header.
  expect(answerRevealScroll({ top: 40, bottom: 92 }, room)).toBe(40 - (113 + margin));
  // Grown one line past the composer while typing: only that line's worth.
  expect(answerRevealScroll({ top: 380, bottom: 470 }, room)).toBe(2);
  // Taller than the room: its bottom, where the caret is, wins over its top.
  expect(answerRevealScroll({ top: 50, bottom: 500 }, room)).toBe(500 - (480 - margin));
  expect(answerRevealScroll({ top: 50, bottom: 440 }, { top: 113, bottom: 300 })).toBe(
    440 - (300 - margin),
  );
  // Rounding noise and a room with no height never scroll.
  expect(answerRevealScroll({ top: 300, bottom: 468.5 }, room)).toBe(0);
  expect(answerRevealScroll({ top: 600, bottom: 652 }, { top: 300, bottom: 310 })).toBe(0);
});

it("puts the composer-backed field inside each question in the thread", () => {
  expect(card).not.toContain("AppTextInput");
  const questions = card.indexOf("props.questions.map(");
  const field = card.indexOf("<ComposerAnswerField");
  const footer = card.indexOf("{props.held ? (");
  expect(questions).toBeGreaterThan(0);
  expect(field).toBeGreaterThan(questions);
  expect(field).toBeLessThan(footer);
  expect(card).toContain("predictionEntries={props.predictionEntries}");
  expect(card).toContain("feed={props.feed}");
  expect(card).toContain("onSubmit={dictating ? undefined : props.onSend}");
  // The card has no Send of its own any more: the composer's Send carries the answers.
  expect(card).not.toContain("Send answers");
  expect(card).toContain("answerFields.current[question.id]?.cancelDictation()");
  // Every name the override imports from the overlay is one the overlay exports.
  for (const [names, source] of [
    [["ComposerAnswerField", "ComposerAnswerFieldHandle", "AnswerFieldFeed"], answerFieldSource],
    [["answerOwnerKey"], answerHelpersSource],
  ] as const) {
    for (const name of names)
      expect(source).toMatch(new RegExp(`export (?:function|type) ${name}\\b`));
  }
});

it("feeds the card the thread's wording and key, and the field the composer's prediction props", () => {
  const screen = auditedSource("apps/mobile/src/features/threads/ThreadDetailScreen.tsx");
  const cardUse = screen.slice(screen.indexOf("<ConnectedThreadQuestions"));
  expect(cardUse.slice(0, cardUse.indexOf("/>"))).toContain(
    "predictionEntries={selectedThreadFeed}\n        threadKey={selectedThreadKey}",
  );
  // The card scrolls the same list, with the same end cover, that the feed itself is given.
  const feedUse = screen.slice(screen.indexOf("<ThreadFeed"));
  for (const [name, value] of [
    ["listRef", "listRef"],
    ["contentInsetEndAdjustment", "combinedContentInsetEndAdjustment"],
    ["keyboardOffset", "composerKeyboardOffset"],
  ]) {
    expect(cardUse.slice(0, cardUse.indexOf("onSend="))).toContain(
      name === value ? `${name},` : `${name}: ${value},`,
    );
    expect(feedUse).toContain(`${name}={${value}}`);
  }
  expect(answerFieldSource).toContain("predictionScope: props.ownerKey");
  expect(answerFieldSource).toContain("inlinePrediction(props.value, history)");
  expect(auditedSource("apps/mobile/src/native/T3ComposerEditor.ios.tsx")).toContain(
    "predictionScope: props.predictionScope",
  );
});

it("trades the scroll-to-end button for the open-questions pill while questions are open", () => {
  // Questions sit inside the agent's message now; while any are open, the pill that scrolls to
  // them stands in for scroll-to-end, so the two never stack.
  const screen = auditedSource("apps/mobile/src/features/threads/ThreadDetailScreen.tsx");
  const shown = screen.slice(screen.indexOf("const showScrollToEndButton ="));
  expect(shown.slice(0, shown.indexOf(";"))).toContain("&& !isAtEnd && !openQuestions.length");
  expect(screen).toContain("showScrollToEnd={showScrollToEndButton}");
  expect(screen).toContain("<OpenQuestionsPill count={openQuestions.length}");
  expect(screen).not.toContain("<ThreadQuestionsCard");
});
