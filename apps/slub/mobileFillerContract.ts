import { fillerOffsets, fillerRemoval } from "./fillerFeedbackContract";

type Selection = { start: number; end: number };
export type MobileCue = {
  text: string;
} & ({ kind: "offer"; from: number } | { kind: "undo"; original: string; selection: Selection });

// Only native typing and accepted transcript writes call this. Opening a saved
// draft, toggling the setting, Keep and Undo must never cause a tap.
export function observeFiller(before: string, text: string, cue: MobileCue | null) {
  const next = fillerOffsets(text);
  if (!next.length) return { cue: null, tap: false };
  const old = fillerOffsets(before);
  if (next.length > old.length) {
    // Match occurrences in the unchanged prefix and suffix so inserting a
    // second instance before the first offers to remove the new one.
    let prefix = 0;
    while (prefix < before.length && before[prefix] === text[prefix]) prefix++;
    let suffix = 0;
    while (suffix < before.length && before.at(-suffix - 1) === text.at(-suffix - 1)) suffix++;
    if (suffix > prefix) prefix = Math.min(prefix, before.length - suffix);
    else suffix = Math.min(suffix, before.length - prefix);
    const preserved = new Set(
      old.flatMap((at) =>
        at + "I think".length <= prefix
          ? [at]
          : at >= before.length - suffix
            ? [at + text.length - before.length]
            : [],
      ),
    );
    const from = next.find((at) => !preserved.has(at));
    if (from !== undefined) return { cue: { kind: "offer", text, from } as const, tap: true };
  }
  if (cue?.text === before && cue.kind === "offer" && old.length === next.length) {
    const from = next[old.indexOf(cue.from)];
    if (from !== undefined) return { cue: { kind: "offer", text, from } as const, tap: false };
  }
  return { cue: null, tap: false };
}

export function applyFiller(cue: MobileCue, text: string | null, selection: Selection) {
  if (cue.text !== text) return null;
  if (cue.kind === "undo") return { text: cue.original, selection: cue.selection, cue: null };
  const range = fillerRemoval(text, cue.from);
  if (!range) return null;
  const next = text.slice(0, range.start) + text.slice(range.end);
  const map = (at: number) => at - Math.max(0, Math.min(at, range.end) - range.start);
  return {
    text: next,
    selection: { start: map(selection.start), end: map(selection.end) },
    cue: { kind: "undo", original: text, text: next, selection } as const,
  };
}
