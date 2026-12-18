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
  feedEndCover,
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

it("lets only the answer that has focus now scroll the feed", () => {
  // Moving to another answer shows the keyboard again while the old field still subscribes; it
  // pulled the feed back to itself and hid the new answer behind the keyboard.
  const reveal = answerFieldSource.slice(answerFieldSource.indexOf("const reveal = () => {"));
  expect(reveal.slice(0, reveal.indexOf("\n  };"))).toContain(
    "if (focusedAnswer === self.current) {\n      revealInFeed(",
  );
  expect(answerFieldSource).toContain(
    "focusedAnswer = self.current;\n              setFocused(true);",
  );
  expect(answerFieldSource).toContain(
    "if (focusedAnswer === self.current) focusedAnswer = null;\n              setFocused(false);",
  );
  // The keyboard's show event waits a frame, so the new answer's focus has landed first.
  expect(answerFieldSource).toContain("frame = requestAnimationFrame(() => reveal());");
});

it("keeps a revealed answer clear of the floating control row above the composer", () => {
  const cover = { keyboard: 336, keyboardOffset: 34, composer: 60, controlRow: 48.5 };
  // Nothing floating: the feed is told only composer plus its end gap, so the button's row wins.
  expect(feedEndCover({ ...cover, feedInset: 72 })).toBe(336 - 34 + 60 + 48.5);
  // A working status already reserves its row in the feed's inset; nothing is counted twice.
  expect(feedEndCover({ ...cover, feedInset: 60 + 48.5 })).toBe(336 - 34 + 60 + 48.5);
  // Keyboard down: the composer's own bottom padding covers no keyboard.
  expect(feedEndCover({ ...cover, keyboard: 0, feedInset: 72 })).toBe(60 + 48.5);
  // A taller card the feed reserves beyond the row (an iOS input card) still counts in full.
  expect(feedEndCover({ ...cover, keyboard: 0, feedInset: 300 })).toBe(300);
});

it("holds a focused answer's height through the gap between one prediction and the next", () => {
  // Each keystroke clears the inline prediction, whose wrapped lines count toward the height,
  // before the next one shows; shrinking at once made the field jump on every key.
  const measure = answerFieldSource.slice(answerFieldSource.indexOf("const measureContent"));
  const body = measure.slice(0, measure.indexOf("\n  };\n"));
  expect(body).toContain("if (height >= contentHeight || !focused)");
  expect(body).toContain("ANSWER_FIELD_SHRINK_DELAY_MS");
  expect(answerFieldSource).toContain(
    "onContentSizeChange={(size) => measureContent(size.height)}",
  );
});

it("lands a pending autocorrection in every answer before the composer's Send reads them", () => {
  const composer = auditedSource("apps/mobile/src/features/threads/ThreadComposer.tsx");
  // Same spot, same reason as the composer's own editor flush.
  expect(composer).toContain(
    "if (!keyboard) await Promise.all([inputRef.current?.flushPendingInput(), flushAnswerFields()]);",
  );
  expect(composer).toContain('import { flushAnswerFields } from "../../slub/ComposerAnswerField";');
  expect(answerFieldSource).toMatch(/export async function flushAnswerFields\b/);
  expect(answerFieldSource).toContain("answerFieldFlushes.add(flush)");
  expect(answerFieldSource).toContain("answerFieldFlushes.delete(flush)");
  // A hardware Return in the answer flushes its own editor before sending.
  const submit = answerFieldSource.slice(answerFieldSource.indexOf("const submit = async"));
  expect(submit.slice(0, submit.indexOf("};"))).toContain(
    "await editorRef.current?.flushPendingInput();",
  );
});

it("scrolls the held Send's note above the keyboard after the scroll to the questions", () => {
  const held = card.slice(card.indexOf("{props.held ? ("));
  expect(held.slice(0, held.indexOf(") : null}"))).toContain("<View ref={heldNote}>");
  const effect = card.slice(card.indexOf("if (!props.held) return;"));
  expect(effect.slice(0, effect.indexOf("}, [props.held]);"))).toContain(
    "revealInFeed(heldNote.current, props.feed, barOverlap)",
  );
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
    [
      ["ComposerAnswerField", "ComposerAnswerFieldHandle", "AnswerFieldFeed", "revealInFeed"],
      answerFieldSource,
    ],
    [["answerOwnerKey"], answerHelpersSource],
  ] as const) {
    for (const name of names)
      expect(source).toMatch(new RegExp(`export (?:function|type) ${name}\\b`));
  }
  for (const name of ["HOLD_NOTE_REVEAL_DELAY_MS", "ANSWER_FIELD_SHRINK_DELAY_MS"]) {
    expect(answerHelpersSource).toMatch(new RegExp(`export const ${name}\\b`));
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
  // The composer's own height, so a revealed field can clear the control row above it.
  expect(cardUse.slice(0, cardUse.indexOf("onSend="))).toContain(
    "composerHeight: contentInsetEndAdjustment,",
  );
  expect(screen).toContain("contentInsetEndAdjustment.set(event.nativeEvent.layout.height);");
  expect(answerFieldSource).toContain("predictionScope: props.ownerKey");
  expect(answerFieldSource).toContain("inlinePrediction(props.value, history)");
  expect(auditedSource("apps/mobile/src/native/T3ComposerEditor.ios.tsx")).toContain(
    "predictionScope: props.predictionScope",
  );
});

it("keeps the scroll-to-end button while questions are open, under the open-questions pill", () => {
  // A revealed answer stays clear of the button's row (feedEndCover), so the button no longer
  // needs hiding while questions are open; the pill already sits above it.
  const screen = auditedSource("apps/mobile/src/features/threads/ThreadDetailScreen.tsx");
  const shown = screen.slice(screen.indexOf("const showScrollToEndButton ="));
  expect(shown.slice(0, shown.indexOf(";"))).toContain("&& !isAtEnd");
  expect(shown.slice(0, shown.indexOf(";"))).not.toContain("openQuestions");
  expect(screen).toContain("showScrollToEnd={showScrollToEndButton}");
  expect(screen).toContain("<OpenQuestionsPill count={openQuestions.length}");
  expect(screen).not.toContain("<ThreadQuestionsCard");
});
