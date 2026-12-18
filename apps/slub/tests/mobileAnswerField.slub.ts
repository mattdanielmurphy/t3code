import { expect, it } from "vite-plus/test";
import answerFieldSource from "../mobile/ComposerAnswerField.tsx?raw";
import answerHelpersSource from "../mobile/answerField.ts?raw";
import {
  ANSWER_FIELD_MAX_LINES,
  answerFieldHeight,
  answerFieldInset,
  answerOwnerKey,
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

it("puts the composer-backed field inside each question of the staged iPhone card", () => {
  expect(card).not.toContain("AppTextInput");
  const questions = card.indexOf("props.questions.map(");
  const field = card.indexOf("<ComposerAnswerField");
  const footer = card.indexOf("{props.held ? (");
  expect(questions).toBeGreaterThan(0);
  expect(field).toBeGreaterThan(questions);
  expect(field).toBeLessThan(footer);
  expect(card).toContain("predictionEntries={props.predictionEntries}");
  expect(card).toContain("onSubmit={dictating ? undefined : props.onSend}");
  expect(card).toContain("disabled={disabled || dictating}");
  expect(card).toContain("answerFields.current[question.id]?.cancelDictation()");
  // Every name the override imports from the overlay is one the overlay exports.
  for (const [names, source] of [
    [["ComposerAnswerField", "ComposerAnswerFieldHandle"], answerFieldSource],
    [["answerOwnerKey"], answerHelpersSource],
  ] as const) {
    for (const name of names)
      expect(source).toMatch(new RegExp(`export (?:function|type) ${name}\\b`));
  }
});

it("feeds the card the thread's wording and key, and the field the composer's prediction props", () => {
  const screen = auditedSource("apps/mobile/src/features/threads/ThreadDetailScreen.tsx");
  const cardUse = screen.slice(screen.indexOf("<ThreadQuestionsCard"));
  expect(cardUse.slice(0, cardUse.indexOf("/>"))).toContain(
    "predictionEntries={selectedThreadFeed}\n                        threadKey={selectedThreadKey}",
  );
  expect(answerFieldSource).toContain("predictionScope: props.ownerKey");
  expect(answerFieldSource).toContain("inlinePrediction(props.value, history)");
  expect(auditedSource("apps/mobile/src/native/T3ComposerEditor.ios.tsx")).toContain(
    "predictionScope: props.predictionScope",
  );
});
