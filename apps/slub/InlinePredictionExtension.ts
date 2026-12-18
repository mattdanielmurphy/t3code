import { Extension } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { sentenceEngine, sentenceRequests } from "./sentenceCompletion";
import { insideCode, proseEdit, proseWord, sentenceStart, spellingWord } from "./composerProse";
import { inlinePrediction, sentWord } from "./inlinePrediction";
import "./overrides/inlinePrediction.css";

const rejected = new Set<string>();
const key = new PluginKey<DecorationSet>("slub-inline-prediction");

function accept(view: EditorView, suffix: string, whole = true) {
  const { state } = view;
  if (
    !view.hasFocus() ||
    !view.editable ||
    view.composing ||
    key.getState(state)?.find()[0]?.spec.suffix !== suffix
  )
    return;
  const part = whole ? suffix : (/^\s*\S+\s*/u.exec(suffix)?.[0] ?? suffix);
  const rest = suffix.slice(part.length);
  view.dispatch(
    closeHistory(state.tr)
      .insertText(part)
      .setMeta(key, rest || true)
      .scrollIntoView(),
  );
}

function ghost(view: EditorView, suffix: string) {
  const hint = view.dom.ownerDocument.createElement("span");
  hint.dataset.slubPrediction = suffix;
  hint.setAttribute("role", "button");
  hint.setAttribute("aria-label", suffix);
  hint.setAttribute("aria-keyshortcuts", "Tab Shift+Tab Alt+Tab");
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
    (event.shiftKey && event.altKey) ||
    (event.key === "Escape" && (event.shiftKey || event.altKey)) ||
    event.metaKey ||
    event.ctrlKey ||
    event.isComposing ||
    view.composing ||
    !view.editable
  )
    return false;
  const suffix = key.getState(view.state)?.find()[0]?.spec.suffix;
  if (!suffix) return false;
  if (event.key === "Tab") accept(view, suffix, event.shiftKey || event.altKey);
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
      let typedStart = -1;
      let typedEnd = -1;
      let spelling: { word: string; result?: string; pending: Promise<string> } | undefined;
      type Correction = {
        start: number;
        original: string;
        word: string;
        boundary: string;
        emphasis?: { text: string; standalone: boolean };
      };
      let revert: Correction | undefined;

      // Only extend the emphasis we just created. A second mark can turn
      // a sentence question ("today?") into an emphatic reaction ("what?!").
      function emphasize(view: EditorView, correction: Correction, boundary: string) {
        const { start, emphasis } = correction;
        if (!emphasis) return false;
        const inside = /^[!?]+$/.test(boundary) && (boundary !== "?" || emphasis.standalone);
        const text = emphasis.text + (inside ? boundary : "");
        const { state } = view;
        const italic = state.schema.marks.italic;
        const replacement = (italic ? text : "*" + text + "*") + (inside ? "" : boundary);
        const tr = closeHistory(state.tr).insertText(replacement, start, state.selection.from);
        if (italic) tr.addMark(start, start + text.length, italic.create()).setStoredMarks([]);
        view.dispatch(tr.scrollIntoView());
        revert = { ...correction, boundary };
        return true;
      }

      function checkSpelling(view: EditorView, line: string) {
        const engine = view.dom.ownerDocument.defaultView?.slubSentence;
        const word = engine?.correct && spellingWord(line);
        if (!engine?.correct || !word || rejected.has(word)) return undefined;
        if (word === spelling?.word) return spelling;
        const pending = engine.correct(word).catch(() => "");
        spelling = { word, pending };
        void pending.then((result) => {
          if (spelling?.pending === pending) spelling.result = result;
        });
        return spelling;
      }
      let requests: ReturnType<typeof sentenceRequests> | undefined;
      let freshText: string | undefined;
      function finishWord(view: EditorView, boundary: string, submit?: KeyboardEvent | MouseEvent) {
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
        const paragraph = $from.parent.textBetween(0, $from.parentOffset, "\n", (node) =>
          node.type.name === "hardBreak" ? "\n" : " ",
        );
        if (insideCode(paragraph)) return false;
        const line = paragraph.split("\n").at(-1) ?? "";
        const period = line.endsWith(".") ? "." : "";
        const source = period ? line.slice(0, -1) : line;
        const word = proseWord(source);
        if (!word || rejected.has(word.toLowerCase())) return false;
        const start = from - word.length - period.length;
        const lookup = sentWord(source, history() ?? "") ? undefined : checkSpelling(view, source);
        // The final keystroke can beat the spelling helper. Replay only this
        // editor's action, and only while its original draft is still current.
        if (submit && lookup && lookup.result === undefined) {
          const button = submit.target instanceof Element ? submit.target.closest("button") : null;
          submit.preventDefault();
          submit.stopImmediatePropagation();
          let resumed = false;
          const resume = () => {
            if (resumed) return;
            resumed = true;
            if (
              view.isDestroyed ||
              view.state.doc !== state.doc ||
              typedEnd !== from ||
              !view.editable ||
              view.composing ||
              history() === undefined
            )
              return;
            if (submit instanceof KeyboardEvent && view.hasFocus())
              view.dom.dispatchEvent(new KeyboardEvent("keydown", submit));
            else if (button?.isConnected) button.click();
          };
          const timer = setTimeout(() => {
            lookup.result = "";
            resume();
          }, 100);
          void lookup.pending.then(() => {
            clearTimeout(timer);
            if (typedEnd === from) resume();
          });
          return true;
        }
        const edit = proseEdit(source, lookup?.result, from - typedStart - period.length);
        if (!edit && !(boundary && lookup && lookup.result === undefined)) return false;
        if (boundary && lookup && lookup.result === undefined) {
          // A fast space can beat the IPC response. Only patch the exact edit
          // that inserted this boundary, never a subsequent draft or undo.
          void lookup.pending.then((result) => {
            if (
              !result ||
              view.isDestroyed ||
              !view.hasFocus() ||
              !view.editable ||
              view.composing ||
              view.state.doc !== tr.doc ||
              !view.state.selection.eq(tr.selection) ||
              history() === undefined ||
              rejected.has(lookup.word)
            )
              return;
            const corrected = proseEdit(source, result);
            if (!corrected) return;
            view.dispatch(
              closeHistory(view.state.tr).insertText(
                corrected.text + period + boundary,
                start,
                tr.selection.from,
              ),
            );
            revert = { start, original: word + period, word: lookup.word, boundary };
          });
        }
        typedEnd = -1;
        if (edit?.emphasis) {
          if (rejected.has(source.slice(-edit.length).toLowerCase())) return false;
          return emphasize(
            view,
            {
              start: from - edit.length - period.length,
              original: source.slice(-edit.length) + period,
              word: source.slice(-edit.length).toLowerCase(),
              boundary,
              emphasis: {
                text: edit.text,
                standalone: sentenceStart(source.slice(0, -word.length)),
              },
            },
            period + boundary,
          );
        }
        const tr = closeHistory(state.tr).insertText(
          (edit?.text ?? word) + period + boundary,
          start,
          from,
        );
        view.dispatch(tr.scrollIntoView());
        if (edit) revert = { start, original: word + period, word: word.toLowerCase(), boundary };
        return true;
      }
      return [
        new Plugin<DecorationSet>({
          key,
          state: {
            init: () => DecorationSet.empty,
            apply(tr, previous, old) {
              if (tr.docChanged || tr.selectionSet || tr.getMeta("blur")) revert = undefined;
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
            const finish = () => finishWord(view, "");
            const finishClick = (event: MouseEvent) => {
              if (event.target instanceof Element && event.target.closest('button[type="submit"]'))
                finishWord(view, "", event);
            };
            const finishKey = (event: KeyboardEvent) => {
              if (
                event.key === "Enter" &&
                !event.isComposing &&
                event.keyCode !== 229 &&
                !event.repeat
              )
                finishWord(view, "", event);
            };
            const connect = () => {
              if (history() !== undefined) {
                void engine?.("").catch(() => {});
                void view.dom.ownerDocument.defaultView?.slubSentence
                  ?.correct?.("")
                  .catch(() => {});
              }
              form?.removeEventListener("click", finishClick, true);
              form?.removeEventListener("submit", finish, true);
              form = view.dom.closest("form");
              form?.addEventListener("click", finishClick, true);
              form?.addEventListener("submit", finish, true);
            };
            view.dom.addEventListener("keydown", finishKey, true);
            view.dom.addEventListener("focus", connect);
            if (view.hasFocus()) connect();
            return {
              update() {
                if (
                  typedEnd !== -1 &&
                  typedEnd === view.state.selection.from &&
                  history() !== undefined
                ) {
                  const { $from } = view.state.selection;
                  if (!$from.marks().length && $from.parent.type.name === "paragraph") {
                    const text = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
                    if (!insideCode(text)) checkSpelling(view, text.split("\n").at(-1) ?? "");
                  }
                }
                if (freshText) requests?.update(freshText);
                freshText = undefined;
              },
              destroy() {
                requests?.cancel();
                view.dom.removeEventListener("focus", connect);
                view.dom.removeEventListener("keydown", finishKey, true);
                form?.removeEventListener("click", finishClick, true);
                form?.removeEventListener("submit", finish, true);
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
                if (
                  direct &&
                  ch &&
                  /^[!?]$/.test(ch) &&
                  revert?.emphasis &&
                  /^[!?]+$/.test(revert.boundary) &&
                  view.editable &&
                  history() !== undefined
                ) {
                  event.preventDefault();
                  return emphasize(view, revert, revert.boundary + ch);
                }
                if (direct && ch && revert?.boundary === "." && /^[a-z0-9_-]$/i.test(ch)) {
                  event.preventDefault();
                  view.dispatch(
                    view.state.tr.insertText(
                      revert.original + "." + ch,
                      revert.start,
                      view.state.selection.from,
                    ),
                  );
                  return true;
                }
                if (direct && ch && /^[ .,!?;:]$/.test(ch) && finishWord(view, ch)) {
                  event.preventDefault();
                  return true;
                }
                // A period on an unchanged word can still be followed by Send.
                const at = view.state.selection.from;
                if (at !== typedEnd) typedStart = at;
                typedEnd =
                  direct && ch && (/^[a-z]$/i.test(ch) || (". '’".includes(ch) && at === typedEnd))
                    ? at + 1
                    : -1;
                return false;
              },
              keydown(view, event) {
                if (
                  event.key === "Backspace" &&
                  revert &&
                  !event.isComposing &&
                  !view.composing &&
                  !event.metaKey &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  view.editable
                ) {
                  event.preventDefault();
                  if (revert.emphasis && /^[!?]{2,}$/.test(revert.boundary))
                    return emphasize(view, revert, revert.boundary.slice(0, -1));
                  rejected.add(revert.word);
                  view.dispatch(
                    closeHistory(view.state.tr).insertText(
                      revert.original,
                      revert.start,
                      view.state.selection.from,
                    ),
                  );
                  return true;
                }
                if (event.key === "Escape") requests?.cancel();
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
