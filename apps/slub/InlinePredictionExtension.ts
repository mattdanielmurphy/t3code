import { Extension } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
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
      return [
        new Plugin<DecorationSet>({
          key,
          state: {
            init: () => DecorationSet.empty,
            apply(tr, previous, old) {
              if (tr.getMeta(key) || tr.getMeta("blur") || !tr.selection.empty)
                return DecorationSet.empty;
              if (!tr.docChanged)
                return tr.selection.eq(old.selection) ? previous : DecorationSet.empty;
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
              )
                return DecorationSet.empty;
              const context = history();
              if (context === undefined) return DecorationSet.empty;
              const text = $from.parent.textBetween(
                Math.max(0, $from.parentOffset - 200),
                $from.parentOffset,
                "\n",
                "\n",
              );
              const suffix = inlinePrediction(text, context);
              if (!suffix) return DecorationSet.empty;
              return DecorationSet.create(tr.doc, [
                Decoration.widget($from.pos, (view) => ghost(view, suffix), {
                  suffix,
                  side: 1,
                  ignoreSelection: true,
                  stopEvent: () => true,
                }),
              ]);
            },
          },
          props: {
            decorations: (state) => key.getState(state),
            handleDOMEvents: {
              compositionstart(view) {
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
