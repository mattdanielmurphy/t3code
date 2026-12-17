import { insideCode } from "./composerProse";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

const pairs = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["“", "”"],
  ["‘", "’"],
]);
const closers = new Set(pairs.values());

// Only intercept direct, cancellable edits. ProseMirror still owns selected text,
// clipboard edits, composition, rich Markdown and replacements from dictation.
export function handleComposerPair(view: EditorView, event: InputEvent): boolean {
  if (
    !view.editable ||
    view.composing ||
    event.isComposing ||
    !event.cancelable ||
    event.defaultPrevented
  )
    return false;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const backspace = event.inputType === "deleteContentBackward";
  const key = event.data;
  if (
    !backspace &&
    (event.inputType !== "insertText" || !key || (!pairs.has(key) && !closers.has(key)))
  )
    return false;

  const { $from, from } = selection;
  const { parent, parentOffset: pos } = $from;
  const left = parent.textBetween(Math.max(0, pos - 2), pos, "", "\uFFFC");
  const after = parent.textBetween(pos, Math.min(parent.content.size, pos + 1), "", "\uFFFC");
  // A typed closing tick still steps past the one we inserted. Everything
  // between the ticks belongs to the example, including unmatched quotes.
  if (
    !(after === "`" && (key === "`" || (backspace && left.endsWith("`")))) &&
    (parent.type.spec.code ||
      $from.marks().some((mark) => mark.type.spec.code) ||
      insideCode(parent.textBetween(0, pos, "\n", "\n")))
  )
    return false;
  const tr = view.state.tr;
  if (backspace) {
    if (pairs.get(left.slice(-1)) !== after || left.startsWith("\\") || !after) return false;
    tr.delete(from - 1, from + 1);
  } else if (key && key === after && closers.has(key) && !left.endsWith("\\")) {
    tr.setSelection(TextSelection.create(tr.doc, from + 1));
  } else {
    const close = key && pairs.get(key);
    if (!key || !close || left.endsWith("\\") || (after && !/[\s)\]}.,!?;:'"’”`]/u.test(after)))
      return false;
    if (/['"`‘“]/u.test(key) && /[\p{L}\p{M}\p{N}_]$/u.test(left)) return false;
    if (key === "`" && left === "``") return false;
    tr.insertText(key + close, from);
    tr.setSelection(TextSelection.create(tr.doc, from + 1));
  }
  event.preventDefault();
  view.dispatch(closeHistory(tr).scrollIntoView());
  return true;
}
