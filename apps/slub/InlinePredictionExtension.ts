import { Extension } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { sentenceEngine, sentenceRequests } from "./sentenceCompletion";
import { proseEdit } from "./composerProse";
import { inlinePrediction } from "./inlinePrediction";
import "./overrides/inlinePrediction.css";

const key = new PluginKey<DecorationSet>("slub-inline-prediction");

function accept(view: EditorView, suffix: string) {
  const { state } = view;
  if (
    !view.hasFocus() ||
    !view.editable ||
    view.composing ||
    key.getState(state)?.find()[0]?.spec.suffix !== suffix
  )
    return;
  view.dispatch(closeHistory(state.tr).insertText(suffix).scrollIntoView());
}

function ghost(view: EditorView, suffix: string) {
  const hint = view.dom.ownerDocument.createElement("span");
  hint.dataset.slubPrediction = suffix;
  hint.setAttribute("role", "button");
  hint.setAttribute("aria-label", suffix);
  hint.setAttribute("aria-keyshortcuts", "Tab");
  hint.onpointerdown = (event) => event.preventDefault();
  hint.onclick = () => {
    if (hint.isConnected) accept(view, suffix);
  };
  return hint;
}

function preview(state: Transaction, suffix: string) {
  return DecorationSet.create(state.doc, [
    Decoration.widget(state.selection.from, (view) => ghost(view, suffix), {
      suffix,
      side: 1,
      ignoreSelection: true,
      stopEvent: () => true,
    }),
  ]);
}

export function predictionKey(view: EditorView, event: KeyboardEvent) {
  if (
    (event.key !== "Tab" && event.key !== "Escape") ||
    event.shiftKey ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.isComposing ||
    view.composing ||
    !view.editable
  )
    return false;
  const suffix = key.getState(view.state)?.find()[0]?.spec.suffix;
  if (!suffix) return false;
  if (event.key === "Tab") accept(view, suffix);
  else view.dispatch(view.state.tr.setMeta(key, true));
  return true;
}

export function predictionExtension(history: () => string | undefined) {
  return Extension.create({
    name: "slub-inline-prediction",
    addProseMirrorPlugins() {
      const editor = this.editor;
      // Only a word just typed here is eligible. In particular, a space after
      // paste, Undo or switching drafts must not rewrite the preceding text.
      let typedEnd = -1;
      let requests: ReturnType<typeof sentenceRequests> | undefined;
      let freshText: string | undefined;
      function finishWord(view: EditorView, boundary: string) {
        const { state } = view;
        const { $from, empty, from } = state.selection;
        if (
          typedEnd !== from ||
          !empty ||
          !view.editable ||
          view.composing ||
          $from.parent.type.name !== "paragraph" ||
          $from.parentOffset !== $from.parent.content.size ||
          $from.marks().length > 0 ||
          history() === undefined
        )
          return false;
        const line =
          $from.parent
            .textBetween(0, $from.parentOffset, "\n", (node) =>
              node.type.name === "hardBreak" ? "\n" : " ",
            )
            .split("\n")
            .at(-1) ?? "";
        const period = line.endsWith(".") ? "." : "";
        const edit = proseEdit(period ? line.slice(0, -1) : line);
        if (!edit) return false;
        const start = from - edit.length - period.length;
        const italic = edit.emphasis && state.schema.marks.italic;
        const replacement = edit.emphasis && !italic ? "*" + edit.text + "*" : edit.text;
        const tr = closeHistory(state.tr).insertText(replacement + period + boundary, start, from);
        if (italic) tr.addMark(start, start + edit.text.length, italic.create()).setStoredMarks([]);
        typedEnd = -1;
        view.dispatch(tr.scrollIntoView());
        return true;
      }
      return [
        new Plugin<DecorationSet>({
          key,
          state: {
            init: () => DecorationSet.empty,
            apply(tr, previous, old) {
              if (
                (tr.docChanged || tr.selectionSet) &&
                (tr.selection.from !== typedEnd ||
                  !tr.selection.empty ||
                  isHistoryTransaction(tr) ||
                  tr.getMeta("paste") ||
                  tr.getMeta("preventUpdate"))
              )
                typedEnd = -1;
              const generated = tr.getMeta(key);
              if (typeof generated === "string") return preview(tr, generated);
              freshText = undefined;
              if (
                generated ||
                tr.getMeta("blur") ||
                !tr.selection.empty ||
                (!tr.docChanged && !tr.selection.eq(old.selection))
              ) {
                requests?.cancel();
                return DecorationSet.empty;
              }
              if (!tr.docChanged) return previous;
              const { $from } = tr.selection;
              if (
                !editor.isFocused ||
                !editor.isEditable ||
                editor.view.composing ||
                tr.getMeta("composition") != null ||
                tr.getMeta("preventUpdate") ||
                isHistoryTransaction(tr) ||
                tr.doc.content.size !== old.doc.content.size + 1 ||
                $from.pos !== tr.doc.content.size - 1 ||
                $from.parent.type.name !== "paragraph" ||
                $from.marks().some((mark) => mark.type.spec.code)
              ) {
                requests?.cancel();
                return DecorationSet.empty;
              }
              const context = history();
              if (context === undefined) {
                requests?.cancel();
                return DecorationSet.empty;
              }
              const text = $from.parent.textBetween(
                Math.max(0, $from.parentOffset - 320),
                $from.parentOffset,
                "\n",
                "\n",
              );
              const previousSuffix: string | undefined = previous.find()[0]?.spec.suffix;
              const tail = text.slice(-1);
              const suffix =
                previousSuffix?.startsWith(tail) &&
                previousSuffix.length > 1 &&
                tr.selection.from === old.selection.from + 1
                  ? previousSuffix.slice(1)
                  : inlinePrediction(text, context);
              if (!suffix) freshText = text;
              else requests?.cancel();
              if (!suffix) return DecorationSet.empty;
              return preview(tr, suffix);
            },
          },
          view(view) {
            const engine = sentenceEngine(view.dom.ownerDocument.defaultView!);
            if (engine)
              requests = sentenceRequests(engine, (suffix) => {
                if (
                  !view.isDestroyed &&
                  view.hasFocus() &&
                  view.editable &&
                  !view.composing &&
                  history() !== undefined &&
                  !key.getState(view.state)?.find().length
                ) {
                  view.dispatch(view.state.tr.setMeta(key, suffix));
                }
              });
            // Tiptap creates the view before React mounts it in the form.
            let form: HTMLFormElement | null = null;
            const finish = (event: MouseEvent) => {
              if (event.target instanceof Element && event.target.closest('button[type="submit"]'))
                finishWord(view, "");
            };
            const connect = () => {
              if (history() !== undefined) void engine?.("").catch(() => {});
              form?.removeEventListener("click", finish, true);
              form = view.dom.closest("form");
              form?.addEventListener("click", finish, true);
            };
            view.dom.addEventListener("focus", connect);
            if (view.hasFocus()) connect();
            return {
              update() {
                if (freshText) requests?.update(freshText);
                freshText = undefined;
              },
              destroy() {
                requests?.cancel();
                view.dom.removeEventListener("focus", connect);
                form?.removeEventListener("click", finish, true);
              },
            };
          },
          props: {
            decorations: (state) => key.getState(state),
            handleDOMEvents: {
              beforeinput(view, event) {
                const ch = event.data;
                const direct =
                  event.inputType === "insertText" &&
                  !event.isComposing &&
                  !view.composing &&
                  event.cancelable &&
                  !event.defaultPrevented &&
                  view.state.selection.empty;
                if (direct && ch && /^[ ,!?;:]$/.test(ch) && finishWord(view, ch)) {
                  event.preventDefault();
                  return true;
                }
                // A period might start a file extension. Wait for space or send.
                const at = view.state.selection.from;
                typedEnd =
                  direct && ch && (/^[a-z]$/i.test(ch) || (ch === "." && at === typedEnd))
                    ? at + 1
                    : -1;
                return false;
              },
              keydown(view, event) {
                if (event.key === "Escape") requests?.cancel();
                if (event.key === "Enter" && !event.isComposing && !event.repeat)
                  finishWord(view, "");
                return false;
              },
              compositionstart(view) {
                requests?.cancel();
                typedEnd = -1;
                if (key.getState(view.state)?.find().length)
                  view.dispatch(view.state.tr.setMeta(key, true));
                return false;
              },
            },
          },
        }),
      ];
    },
  });
}
