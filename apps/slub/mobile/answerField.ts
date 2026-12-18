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

/**
 * How long a focused field keeps its taller height when the editor reports a shorter one. A
 * keystroke clears the inline prediction a moment before the next one shows, so without the wait
 * the prediction's wrapped lines leave and come back on every key and the field jumps.
 */
export const ANSWER_FIELD_SHRINK_DELAY_MS = 350;

/** Space a revealed answer field keeps from the header above it and the composer below it. */
export const ANSWER_REVEAL_MARGIN = 12;

/**
 * How much of the feed's end is covered, in points: the part of the keyboard the composer's own
 * padding doesn't absorb, then the composer with the floating control row above it. The
 * scroll-to-end button shows in that row whenever the feed is short of its end, which a revealed
 * field leaves it, so a field kept clear of the row is never under the button.
 */
export function feedEndCover(cover: {
  readonly keyboard: number;
  readonly keyboardOffset: number;
  /** What the feed list itself is told covers its end. */
  readonly feedInset: number;
  readonly composer: number;
  readonly controlRow: number;
}): number {
  return (
    Math.max(0, cover.keyboard - cover.keyboardOffset) +
    Math.max(cover.feedInset, cover.composer + cover.controlRow)
  );
}

type VerticalSpan = { readonly top: number; readonly bottom: number };

/**
 * How far to scroll the thread feed so a focused answer field sits in the room the feed shows
 * between the header and what covers its end (keyboard and composer), all in window points.
 * Positive scrolls the content up. A field taller than the room keeps its bottom in view, where
 * the caret is while you type at the end; one already in the room needs no scroll.
 */
export function answerRevealScroll(
  field: VerticalSpan,
  room: VerticalSpan,
  margin = ANSWER_REVEAL_MARGIN,
): number {
  const top = room.top + margin;
  const bottom = room.bottom - margin;
  if (bottom <= top) return 0;
  const scroll =
    field.bottom > bottom || field.bottom - field.top > bottom - top
      ? field.bottom - bottom
      : field.top < top
        ? field.top - top
        : 0;
  // Sub-point differences are layout rounding, not a field out of view.
  return Math.abs(scroll) < 1 ? 0 : scroll;
}

/**
 * How long the "send again to skip" note waits before scrolling itself above the keyboard. The
 * held Send first scrolls the feed to the open questions; revealing mid-scroll would measure a
 * moving row.
 */
export const HOLD_NOTE_REVEAL_DELAY_MS = 450;
