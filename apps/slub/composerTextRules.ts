import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  insideCode,
  revertEdit,
  smartSymbolEdit,
  type TextAreaEdit,
  type TextAreaMode,
} from "./hudkit/hudTextArea";

// HUD Kit's text area rules inside the composer's editor (main composer, answers and comments):
// smart symbols and Backspace-to-revert. Wrapping a selection stays with the editor itself. Only direct, cancellable typing
// reaches them; ProseMirror keeps composition (IME, dictation), paste and drops.

const leafText = (node: ProseMirrorNode) => (node.type.name === "hardBreak" ? "\n" : "￼");

/** The last symbol change, in document positions, while its document is still current. */
const lastChange = new WeakMap<
  EditorView,
  { doc: ProseMirrorNode; edit: TextAreaEdit; offset: number }
>();

export function handleComposerTextRules(
  view: EditorView,
  event: InputEvent,
  mode: TextAreaMode,
): boolean {
  const last = lastChange.get(view);
  lastChange.delete(view);
  if (
    !view.editable ||
    view.composing ||
    event.isComposing ||
    !event.cancelable ||
    event.defaultPrevented
  )
    return false;
  const { state } = view;
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  const { $from, from } = selection;

  if (event.inputType === "deleteContentBackward") {
    if (!last || last.doc !== state.doc || !selection.empty) return false;
    const undo = revertEdit(last.edit, from - last.offset);
    if (!undo) return false;
    event.preventDefault();
    const tr = closeHistory(state.tr).insertText(undo.insert, undo.from + last.offset, from);
    tr.setSelection(TextSelection.create(tr.doc, undo.select.end + last.offset));
    view.dispatch(tr.scrollIntoView());
    return true;
  }
  if (event.inputType !== "insertText" || !event.data || event.data.length !== 1) return false;
  const typed = event.data;
  const inCode =
    $from.parent.type.spec.code === true || $from.marks().some((mark) => mark.type.spec.code);

  // Typed quotes and brackets over a selection already wrap it (the editor's own handleTextInput,
  // which also keeps chips and marks intact).
  if (!selection.empty) return false;

  if (mode !== "prose" || inCode) return false;
  if (insideCode(state.doc.textBetween(0, from, "\n", leafText))) return false;
  const offset = $from.start();
  const before = $from.parent.textBetween(0, $from.parentOffset, "\n", leafText);
  const edit = smartSymbolEdit(before, typed, $from.parentOffset, mode);
  if (!edit) return false;
  event.preventDefault();
  // The typed character lands as ordinary typing; the symbol is its own Undo step after it, so
  // ⌘Z brings back exactly what was typed.
  view.dispatch(state.tr.insertText(typed, from));
  const tr = closeHistory(view.state.tr).insertText(
    edit.insert,
    edit.from + offset,
    edit.to + offset + typed.length,
  );
  tr.setSelection(TextSelection.create(tr.doc, edit.select.end + offset));
  view.dispatch(tr.scrollIntoView());
  lastChange.set(view, { doc: view.state.doc, edit, offset });
  return true;
}
