import { diffArrays, diffChars } from "diff";
import { continuedSpeech, formatInlineSpeech } from "./dictationProse";

type Range = { readonly start: number; readonly end: number };
type Draft = { readonly text: string; readonly selection: Range };
type Edit = Range & { readonly text: string };

function replacement(before: string | string[], after: string | string[]) {
  const length = Math.min(before.length, after.length);
  let start = 0;
  while (start < length && before[start] === after[start]) start++;
  let suffix = 0;
  while (suffix < length - start && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  return { start, end: before.length - suffix, to: after.length - suffix };
}

function tokens(text: string) {
  return text.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*|[ \t]+|[^\n]|\n/gu) ?? [];
}

// Use word boundaries for corrections. "form" → "from" must replace the whole word
// even when a later recognizer pass changes the spelling again.
function changes(before: string[], after: string[], foldCase = false) {
  const parts = diffArrays(before, after, {
    maxEditLength: 512,
    comparator: (a, b) => a === b || (foldCase && a.toLowerCase() === b.toLowerCase()),
  });
  if (!parts) {
    const { start, end, to } = replacement(before, after);
    return [{ start, end, text: after.slice(start, to).join("") }];
  }
  const edits: Edit[] = [];
  let at = 0;
  for (const part of parts) {
    if (!part.added && !part.removed) {
      at += part.count;
      continue;
    }
    const last = edits.at(-1);
    const current = last?.end === at ? edits.pop() : undefined;
    if (part.removed) at += part.count;
    edits.push({
      start: current?.start ?? at - (part.removed ? part.count : 0),
      end: at,
      text: (current?.text ?? "") + (part.added ? part.value.join("") : ""),
    });
  }
  return edits;
}

function replay(base: string[], edits: Edit[], next: string, left: string, english: boolean) {
  const incoming = tokens(next);
  // Align only the original passage plus room for recognition revisions. A long
  // continuation must not exhaust the diff budget or move earlier edits.
  // A later preview may move the old final period to the end of the new
  // sentence. Anchor the user's replacement to the preceding words instead.
  const last = edits.at(-1);
  const replacesStop =
    last?.end === base.length && last.start < base.length && /^[.!?]$/.test(base.at(-1) ?? "");
  const alignment = replacesStop ? base.slice(0, -1) : base;
  const updates = changes(alignment, incoming.slice(0, base.length + 64), true);
  function locate(point: number, right: boolean) {
    let offset = 0;
    for (const change of updates) {
      if (point < change.start) break;
      const added = tokens(change.text).length;
      const removed = change.end - change.start;
      if (point === change.start && !removed) return point + offset + (right ? added : 0);
      if (point <= change.end) {
        // A revised last word and newly spoken words often arrive in one update.
        return change.start + offset + Math.min(point - change.start, added);
      }
      offset += added - removed;
    }
    return point + offset;
  }
  let result = "";
  let cursor = 0;
  for (const edit of edits) {
    const atStop = replacesStop && edit === last;
    const start = locate(
      edit.start,
      edit.start !== edit.end && (!atStop || edit.start < alignment.length),
    );
    const stop = atStop ? Math.max(start, locate(alignment.length, false)) : start;
    const end = atStop
      ? stop + Number(/^[.!?]$/.test(incoming[stop] ?? ""))
      : Math.max(start, locate(edit.end, false));
    result += incoming.slice(cursor, start).join("");
    let added = edit.text;
    if (/^\s/u.test(added) && /\s$/u.test(result)) added = added.trimStart();
    result += added;
    cursor = Math.max(cursor, end);
    if (/[.,;:!?]$/u.test(added) && /^[.,;:!?]$/u.test(incoming[cursor] ?? "")) cursor++;
    if ((!result || /\s$/u.test(result)) && /^\s+$/u.test(incoming[cursor] ?? "")) cursor++;
  }
  const tail = incoming.slice(cursor).join("");
  // Only recase machine speech following the manual edit. Never reformat
  // typed text or apply the recognizer's sentence boundary over the edit.
  if (
    english &&
    last?.end === base.length &&
    (/^[ \t]+[A-Z]/.test(tail) || (/[ \t]$/.test(result) && /^[A-Z]/.test(tail)))
  ) {
    const word = tail.trimStart();
    const prefix = left + result;
    return result + tail.slice(0, tail.length - word.length) + continuedSpeech(prefix, word);
  }
  return result + tail;
}

// Keep both ends of a selection attached to the same text across disjoint revisions.
function remap(before: string, after: string, range: Range, enclose: boolean): Range {
  if (before === after) return range;
  const diff =
    Math.abs(before.length - after.length) <= 1024
      ? diffChars(before, after, { maxEditLength: 1024 })
      : undefined;
  const fallback = diff ? undefined : replacement(before, after);
  function map(point: number, right: boolean) {
    let old = 0;
    let next = 0;
    if (!diff) {
      if (!fallback || point < fallback.start || (point === fallback.start && !right)) return point;
      if (point >= fallback.end) return point + fallback.to - fallback.end;
      return fallback.start;
    }
    for (const part of diff) {
      if (part.added) {
        if (point === old && !right) return next;
        next += part.value.length;
      } else {
        if (point < old + part.value.length) {
          return part.removed ? next : next + point - old;
        }
        old += part.value.length;
        if (!part.removed) next += part.value.length;
      }
    }
    return next;
  }
  const start = map(range.start, !enclose);
  return { start, end: Math.max(start, map(range.end, enclose || range.start === range.end)) };
}

export class InlineDictation {
  private text: string;
  private span: Range;
  private machine = "";
  private base: string[] = [];
  private edits: Edit[] = [];
  private readonly wordSpaces: boolean;
  private readonly english: boolean;

  constructor(draft: Draft, locale = "auto") {
    this.text = draft.text;
    this.span = draft.selection;
    this.wordSpaces = !/^(ja|zh|cmn|yue|th|lo|km|my)(-|_|$)/i.test(locale);
    this.english = /^(?:auto|en(?:[-_]|$))/i.test(locale);
  }

  // The field may reject a revision that exceeds its character limit.
  fork(): InlineDictation {
    return Object.assign(new InlineDictation({ text: this.text, selection: this.span }), this);
  }

  get dictatedText() {
    return this.text.slice(this.span.start, this.span.end);
  }

  observe(draft: Draft) {
    if (draft.text === this.text) return;
    if (!this.machine) {
      // The edit callback only has text. Wait for the editor's actual selection.
      return;
    }
    const previous = this.dictatedText;
    // Character diffs can attach the last word of a rewritten prefix to speech
    // when both prefixes contain spaces. Keep the unchanged passage anchored.
    const shift = draft.text.length - this.text.length;
    const start = this.span.start + shift;
    this.span =
      previous &&
      /\s$/u.test(draft.text.slice(0, start)) &&
      draft.text.endsWith(this.text.slice(this.span.start))
        ? { start, end: this.span.end + shift }
        : remap(this.text, draft.text, this.span, true);
    this.text = draft.text;
    if (this.dictatedText === previous) return;
    this.base = tokens(this.machine);
    this.edits = changes(this.base, tokens(this.dictatedText));
  }

  update(draft: Draft, transcript: string): Draft {
    if (!this.machine && draft.text !== this.text) {
      this.text = draft.text;
      this.span = draft.selection;
    } else {
      this.observe(draft);
    }
    const { start, end } = this.span;
    const first = !this.machine;
    let left = this.text.slice(0, start);
    let right = this.text.slice(end);
    const raw = transcript.trim();
    const { text: next, literal } = this.english
      ? formatInlineSpeech(left, raw, right)
      : { text: raw, literal: "" };
    if (!next || next === this.machine) return draft;
    if (this.wordSpaces && !literal.startsWith("`")) {
      if (
        (/[\p{L}\p{N}.!?,:;)\]}”’]$/u.test(left) || (!literal && /["'`]$/.test(left))) &&
        (!right || /^[\s.,;:!?)\]}]/u.test(right) || (literal && right.startsWith(literal))) &&
        /^[\p{L}\p{N}“‘"'`]/u.test(next)
      )
        left += " ";
      if (
        /^[\p{L}\p{N}([{'"]/u.test(right) &&
        !(literal && right.startsWith(literal)) &&
        (!left || /\s$/u.test(left)) &&
        /[\p{L}\p{N}.!?,:;)\]}”’"'`]$/u.test(next)
      )
        right = " " + right;
    }
    this.machine = next;
    const spoken = this.edits.length
      ? replay(this.base, this.edits, next, left, this.english)
      : next;
    this.span = { start: left.length, end: left.length + spoken.length };
    this.text = left + spoken + right;
    const selection = draft.selection;
    const following =
      selection.end === end && (selection.start === end || (first && selection.start === start));
    if (following)
      return { text: this.text, selection: { start: this.span.end, end: this.span.end } };
    return { text: this.text, selection: remap(draft.text, this.text, selection, false) };
  }

  correction() {
    if (!this.edits.length || this.machine === this.dictatedText) return null;
    return { before: this.machine, after: this.dictatedText };
  }
}
