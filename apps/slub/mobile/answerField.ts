// Sizing for ComposerAnswerField. Pure, so the Slub tests can run it without React Native.

/** Lines the answer field grows to before it scrolls. The thread composer stops at the same four. */
export const ANSWER_FIELD_MAX_LINES = 4;

/** The field's resting height, matching the plain text field it replaces. */
const ANSWER_FIELD_MIN_HEIGHT = 52;

/**
 * Top and bottom padding inside the native editor. It centers one line in the resting height, so
 * a tap anywhere in the box lands in the editor.
 */
export function answerFieldInset(lineHeight: number): number {
  return Math.max(8, Math.round((ANSWER_FIELD_MIN_HEIGHT - lineHeight) / 2));
}

/**
 * The editor's height for the text size it reports, padding included. The native editor reports
 * at most four lines, so a longer answer scrolls inside the field.
 */
export function answerFieldHeight(contentHeight: number, lineHeight: number): number {
  const lines = Math.min(lineHeight * ANSWER_FIELD_MAX_LINES, Math.max(lineHeight, contentHeight));
  return Math.ceil(lines) + 2 * answerFieldInset(lineHeight);
}

/**
 * Names one answer field's dictation and prediction state. Question ids are only unique within a
 * thread, so the thread's key keeps two threads' "format" questions apart.
 */
export function answerOwnerKey(threadKey: string | undefined, questionId: string): string {
  return JSON.stringify(["thread-question", threadKey ?? null, questionId]);
}

/** Answers are capped by the reply contract; a paste past the cap keeps its start. */
export function clampAnswer(text: string, maxLength: number | undefined): string {
  return maxLength !== undefined && text.length > maxLength ? text.slice(0, maxLength) : text;
}
