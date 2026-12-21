import { Extension } from "@tiptap/core";
import { correctTypedWord, forgetDictationCorrection } from "./dictationCorrections";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { readThreadSpelling } from "./readThreadSpelling";
import { shortcutDiscovery } from "./shortcutDiscovery";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { sentenceEngine, sentenceRequests } from "./sentenceCompletion";
import { toastManager } from "../web/src/components/ui/toast";
import {
  contextualIts,
  insideCode,
  nameCasing,
  proseEdit,
  proseWord,
  sentenceStart,
  spellingFix,
  spellingWord,
} from "./composerProse";
import { inlinePrediction, sentWord } from "./inlinePrediction";
import "./overrides/inlinePrediction.css";

const rejected = new Set<string>();
const key = new PluginKey<DecorationSet>("slub-inline-prediction");

// A spelling fix still on the page: where its word starts, what was typed and what it became.
// Restoring the typed word at that spot (Backspace, Undo, or by hand) is a "put back".
type Fix = { anchor: number; word: string; original: string; fixed: string };
const MAX_FIXES = 24;

function remember(view: EditorView, action: "putBack" | "used" | "undo", word: string) {
  return (
    view.dom.ownerDocument.defaultView?.slubSentence?.remember?.(action, word).catch(() => false) ??
    Promise.resolve(false)
  );
}

// The person put `word` back after a fix: never change it again, in this session or the next.
function putBack(view: EditorView, word: string) {
  rejected.add(word);
  forgetDictationCorrection(word);
  void remember(view, "putBack", word);
}

// The person finished typing a word Slub leaves alone. The third deliberate use teaches the Mac,
// which clears its red underline everywhere; say so quietly, with a way back.
function used(view: EditorView, word: string) {
  void remember(view, "used", word).then((learned) => {
    if (!learned) return;
    toastManager.add({
      type: "success",
      title: `Learned “${word}”`,
      description: "Your Mac now treats it as a word.",
      actionProps: {
        children: "Undo",
        onClick: () => void remember(view, "undo", word),
      },
    });
  });
}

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

export function predictionExtension(
  history: () => string | undefined,
  scope: () => ScopedThreadRef | null = () => null,
) {
  return Extension.create({
    name: "slub-inline-prediction",
    addProseMirrorPlugins() {
      const editor = this.editor;
      // Only a word just typed here is eligible. In particular, a space after
      // paste, Undo or switching drafts must not rewrite the preceding text.
      let typedStart = -1;
      let typedEnd = -1;
      let typedChange: { from: number; to: number; text: string } | undefined;
      let typedThread: ScopedThreadRef | null = null;
      const sameThread = () => {
        const ref = scope();
        return (
          ref?.threadId === typedThread?.threadId &&
          ref?.environmentId === typedThread?.environmentId
        );
      };
      const declinedPhrases = new Set<string>();
      const declinedWords = new Set<string>();
      const reviewed = new Map<number, string>();
      let spelling: { word: string; result?: string; pending: Promise<string> } | undefined;
      type EmphasisPrevious = {
        text: string;
        bold: boolean;
      };
      type EmphasisInfo = {
        text: string;
        standalone: boolean;
        bold: boolean;
        previous?: EmphasisPrevious;
      };
      type EmphasisRun = {
        start: number;
        end: number;
        nextStart: number;
        text: string;
        standalone: boolean;
        count: number;
      };
      type Correction = {
        start: number;
        original: string;
        word: string;
        boundary: string;
        local?: "phrase" | "word";
        emphasis?: EmphasisInfo;
      };
      let revert: Correction | undefined;
      let emphasisRun: EmphasisRun | undefined;
      let fixes: Fix[] = [];
      // The document the fixes' positions belong to. Another draft's state drops them.
      let tracked: unknown;
      const watch = (fix: Fix) => {
        fixes = [...fixes.filter((item) => item.anchor !== fix.anchor), fix].slice(-MAX_FIXES);
        tracked = editor.view.state.doc;
      };

      // Follows each fix through an edit, then asks whether its typed word is back.
      function trackFixes(tr: Transaction) {
        const stale = tr.before !== tracked;
        tracked = tr.doc;
        if (!fixes.length) return;
        // A sent, cleared or swapped draft takes its fixes with it.
        if (stale || tr.getMeta("preventUpdate") || !tr.doc.textContent.trim()) {
          fixes = [];
          return;
        }
        if (tr.docChanged)
          fixes = fixes.flatMap((fix) => {
            let anchor = fix.anchor;
            for (const [index, step] of tr.steps.entries()) {
              const map = step.getMap();
              // An edit that removes text on both sides of the word's start took the word with it.
              let swallowed = false;
              map.forEach((start, end) => {
                if (start < anchor && end > anchor) swallowed = true;
              });
              if (swallowed) return [];
              const before = tr.docs[index]!;
              const next = before.textBetween(
                Math.min(anchor, before.content.size),
                Math.min(anchor + 1, before.content.size),
                "\n",
                "\n",
              );
              // Text typed just before a word that is still there is not part of it. Typed where
              // the word used to be, it is the word.
              anchor = map.map(anchor, /[A-Za-z]/.test(next) ? 1 : -1);
            }
            return [{ ...fix, anchor }];
          });
        const { empty, from: caret } = tr.selection;
        fixes = fixes.filter((fix) => {
          if (fix.anchor < 1 || fix.anchor > tr.doc.content.size) return false;
          const $anchor = tr.doc.resolve(fix.anchor);
          if (!$anchor.parent.isTextblock) return false;
          const text = $anchor.parent.textBetween(0, $anchor.parent.content.size, "\n", "\n");
          const offset = $anchor.parentOffset;
          // Joined to letters before it: not a word of its own right now.
          if (/[A-Za-z'’]/.test(text[offset - 1] ?? "")) return true;
          // A space deleted with the word and typed again sits between the spot and the word.
          const gap = /^ {0,2}/.exec(text.slice(offset))![0].length;
          const typed = /^[A-Za-z]+/.exec(text.slice(offset + gap))?.[0] ?? "";
          const end = offset + gap + typed.length;
          const back =
            typed !== fix.fixed &&
            typed.toLowerCase() === fix.word &&
            // A fix that only changed capitals is undone only by the exact capitals typed before.
            (fix.fixed.toLowerCase() !== fix.word || typed === fix.original) &&
            !/['’]/.test(text[end] ?? "");
          if (!back) return true;
          // Still being typed: wait until the caret has left the word.
          const start = $anchor.start();
          if (empty && caret >= start + offset && caret <= start + end) return true;
          putBack(editor.view, fix.word);
          return false;
        });
      }

      function matchesEmphasisRun(state: EditorView["state"], run: EmphasisRun) {
        if (run.start < 1 || run.nextStart > state.doc.content.size || run.end >= run.nextStart)
          return false;
        if (state.doc.textBetween(run.end, run.nextStart, "\n", "\n") !== " ") return false;
        let plainSpace = true;
        state.doc.nodesBetween(run.end, run.nextStart, (node) => {
          if (node.isInline && (!node.isText || node.marks.length > 0)) plainSpace = false;
        });
        if (!plainSpace) return false;
        const markType = run.count >= 2 ? state.schema.marks.bold : state.schema.marks.italic;
        if (!markType) {
          const delim = run.count >= 2 ? "**" : "*";
          return state.doc.textBetween(run.start, run.end, "\n", "\n") === delim + run.text + delim;
        }
        if (state.doc.textBetween(run.start, run.end, "\n", "\n") !== run.text) return false;
        let styled = true;
        state.doc.nodesBetween(run.start, run.end, (node) => {
          if (
            node.isInline &&
            (!node.isText || node.marks.length !== 1 || !markType.isInSet(node.marks))
          )
            styled = false;
        });
        return styled;
      }

      function restoreEmphasisNodes(
        state: EditorView["state"],
        correction: Correction,
        suffix = "",
      ) {
        const previous = correction.emphasis?.previous;
        const plain = correction.original + suffix;
        if (!previous) return [state.schema.text(plain)];
        const markType = previous.bold ? state.schema.marks.bold : state.schema.marks.italic;
        if (!markType) {
          const delim = previous.bold ? "**" : "*";
          return [state.schema.text(delim + previous.text + delim + " " + plain)];
        }
        return [
          state.schema.text(previous.text, [markType.create()]),
          state.schema.text(" " + plain),
        ];
      }

      // Only extend the emphasis we just created. A second mark can turn
      // a sentence question ("today?") into an emphatic reaction ("what?!").
      function emphasize(
        view: EditorView,
        correction: Correction,
        boundary: string,
        count?: number,
      ) {
        const { start, emphasis } = correction;
        if (!emphasis) return false;
        const inside = /^[!?]+$/.test(boundary) && (boundary !== "?" || emphasis.standalone);
        const text = emphasis.text + (inside ? boundary : "");
        const { state } = view;
        const markType = emphasis.bold ? state.schema.marks.bold : state.schema.marks.italic;
        const delim = emphasis.bold ? "**" : "*";
        const styled = markType ? text : delim + text + delim;
        const nodes = markType
          ? [
              state.schema.text(text, [markType.create()]),
              ...(!inside && boundary ? [state.schema.text(boundary)] : []),
            ]
          : [state.schema.text(styled + (inside ? "" : boundary))];
        const tr = closeHistory(state.tr)
          .replaceWith(start, state.selection.from, nodes)
          .setStoredMarks([]);
        view.dispatch(tr.scrollIntoView());
        revert = { ...correction, boundary };
        if (boundary === " " && count !== undefined) {
          emphasisRun = {
            start,
            end: start + styled.length,
            nextStart: tr.selection.from,
            text: emphasis.text,
            standalone: emphasis.standalone,
            count,
          };
        }
        return true;
      }

      function deleteTypedText(view: EditorView) {
        const { state } = view;
        const { empty, from, $from } = state.selection;
        if (!empty || !view.editable || view.composing || !sameThread()) return false;
        if (revert?.emphasis) {
          const { start } = revert;
          const nodes = restoreEmphasisNodes(state, revert);
          typedEnd = -1;
          view.dispatch(
            closeHistory(state.tr)
              .replaceWith(start, from, nodes)
              .setStoredMarks([])
              .scrollIntoView(),
          );
          return true;
        }
        // Keep the untouched prefix of the current run of direct keystrokes.
        if (
          from !== typedEnd ||
          from <= typedStart ||
          !$from.parentOffset ||
          $from.marks().length > 0 ||
          !/^[a-z .'’]$/i.test(state.doc.textBetween(from - 1, from))
        )
          return false;
        typedEnd = from - 1;
        typedChange = { from: typedEnd, to: from, text: "" };
        view.dispatch(state.tr.delete(typedEnd, from).scrollIntoView());
        return true;
      }

      function checkSpelling(view: EditorView, line: string) {
        const engine = view.dom.ownerDocument.defaultView?.slubSentence;
        const word = engine?.correct && spellingWord(line);
        if (
          !engine?.correct ||
          !word ||
          rejected.has(word) ||
          readThreadSpelling(scope())?.words.has(word)
        )
          return undefined;
        if (word === spelling?.word) return spelling;
        const pending = engine.correct(word).catch(() => "");
        spelling = { word, pending };
        void pending.then((result) => {
          if (spelling?.pending === pending) spelling.result = result;
        });
        return spelling;
      }
      // Keep spelling and prose edits active. Only the comparison tests opt into completions.
      const completions =
        import.meta.env.MODE === "test" && import.meta.env.VITE_TEST_COMPLETIONS === "1";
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
          !sameThread() ||
          ($from.parentOffset !== $from.parent.content.size &&
            $from.nodeAfter?.type.name !== "hardBreak" &&
            !/^[\s.,!?;:…—–)\]}”"]/.test($from.nodeAfter?.text ?? "") &&
            !(boundary === " " && /^[a-z]/i.test($from.nodeAfter?.text ?? ""))) ||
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
        if (!word) return false;
        const lower = word.toLowerCase();
        const start = from - word.length - period.length;
        if (start < typedStart) return false;
        // Typed again where Slub had just changed it: the person wants their word.
        const again = fixes.find((fix) => fix.anchor === start && fix.word === lower);
        if (again && word !== again.fixed) {
          fixes = fixes.filter((fix) => fix !== again);
          putBack(view, lower);
        }
        const plain = spellingWord(source);
        // The first boundary after a word counts it once ("word." then a space is still one use).
        const name = plain ? readThreadSpelling(scope())?.words.get(plain) : undefined;
        const counts = boundary !== "" && !period && plain !== null && name === undefined;
        if ((word !== word.toUpperCase() && rejected.has(lower)) || declinedWords.has(word)) {
          if (counts) used(view, plain);
          return false;
        }
        // Only review uninterrupted typing from this editor. An explicit apostrophe is
        // never ours to remove. Check at a second boundary, once the following word is whole.
        const phrase = contextualIts.exec(source)?.[1];
        if (
          phrase &&
          phrase.length <= from - typedStart - period.length &&
          !declinedPhrases.has(phrase.toLowerCase()) &&
          !rejected.has("its") &&
          ($from.nodeBefore?.text?.length ?? 0) >= phrase.length + period.length
        ) {
          const anchor = from - period.length - phrase.length;
          // Retyping an entire phrase at its original position is an explicit override too.
          if (reviewed.get(anchor) === phrase.toLowerCase()) {
            declinedPhrases.add(phrase.toLowerCase());
            return false;
          }
          const corrected = phrase.slice(0, 2) + "'" + phrase.slice(2);
          view.dispatch(
            closeHistory(state.tr).insertText(corrected + period + boundary, anchor, from),
          );
          reviewed.set(anchor, phrase.toLowerCase());
          if (reviewed.size > MAX_FIXES) reviewed.delete(reviewed.keys().next().value!);
          revert = {
            start: anchor,
            original: phrase + period,
            word: phrase.toLowerCase(),
            boundary,
            local: "phrase",
          };
          return true;
        }
        const lookup =
          name !== undefined || sentWord(source, history() ?? "")
            ? undefined
            : checkSpelling(view, source);
        // A word that stands as typed counts as a use of it (the helper says so with no fix).
        if (counts) {
          if (lookup)
            void lookup.pending.then((result) => (result ? undefined : used(view, plain)));
          else used(view, plain);
        }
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
              !sameThread() ||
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
        const edit = proseEdit(
          source,
          name || lookup?.result,
          from - typedStart - period.length,
          $from.nodeAfter?.text?.slice(0, 32),
        );
        if (
          edit?.emphasis &&
          !nameCasing.has(lower) &&
          readThreadSpelling(scope())?.words.has(lower)
        )
          return false;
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
              !sameThread() ||
              readThreadSpelling(scope())?.words.has(lookup.word) ||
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
            const fix = spellingFix(lookup.word, result);
            if (fix)
              watch({ anchor: start, word: lookup.word, original: word, fixed: corrected.text });
          });
        }
        typedEnd = -1;
        if (edit?.emphasis) {
          const editStart = from - edit.length - period.length;
          const continuation =
            emphasisRun &&
            editStart === emphasisRun.nextStart &&
            matchesEmphasisRun(state, emphasisRun)
              ? emphasisRun
              : undefined;
          const text = continuation ? continuation.text + " " + edit.text : edit.text;
          const count = continuation ? continuation.count + 1 : 1;
          return emphasize(
            view,
            {
              start: continuation ? continuation.start : editStart,
              original: source.slice(-edit.length) + period,
              word: source.slice(-edit.length).toLowerCase(),
              boundary,
              emphasis: {
                text,
                standalone: continuation
                  ? continuation.standalone
                  : sentenceStart(source.slice(0, -edit.length)),
                bold: count >= 2,
                ...(continuation
                  ? { previous: { text: continuation.text, bold: continuation.count >= 2 } }
                  : {}),
              },
            },
            period + boundary,
            count,
          );
        }
        const tr = closeHistory(state.tr).insertText(
          (edit?.text ?? word) + period + boundary,
          start,
          from,
        );
        view.dispatch(tr.scrollIntoView());
        if (edit)
          revert = {
            start,
            original: word + period,
            word: lower,
            boundary,
            ...(name || edit.reaction || edit.text.includes(" ") ? { local: "word" as const } : {}),
          };
        if (
          boundary === " " &&
          !period &&
          (edit?.text ?? word).toLowerCase() === lower &&
          /^(its|going|time|hard|easy|nice|worth|working|up)$/.test(lower)
        ) {
          typedEnd = tr.selection.from;
        }
        if (
          edit &&
          (correctTypedWord(word) || (lookup?.result && spellingFix(lower, lookup.result)))
        )
          watch({ anchor: start, word: lower, original: word, fixed: edit.text });
        return true;
      }
      return [
        shortcutDiscovery(history),
        new Plugin<DecorationSet>({
          key,
          state: {
            init: () => DecorationSet.empty,
            apply(tr, previous, old) {
              if (tr.getMeta("preventUpdate") || tr.doc.content.size <= 2) reviewed.clear();
              if (isHistoryTransaction(tr) && revert?.local) {
                if (revert.local === "phrase") declinedPhrases.add(revert.word);
                else declinedWords.add(revert.original.replace(/\.$/, ""));
              }
              if (tr.docChanged || tr.selectionSet || tr.storedMarksSet || tr.getMeta("blur"))
                revert = undefined;
              trackFixes(tr);
              const step = tr.steps[0];
              const directChange =
                typedChange &&
                tr.steps.length === 1 &&
                step instanceof ReplaceStep &&
                step.from === typedChange.from &&
                step.to === typedChange.to &&
                step.slice.size === typedChange.text.length &&
                step.slice.content.textBetween(0, step.slice.content.size) === typedChange.text;
              if (
                tr.getMeta("preventUpdate") ||
                (!tr.docChanged && tr.storedMarksSet) ||
                (tr.docChanged &&
                  (!directChange || isHistoryTransaction(tr) || tr.getMeta("paste"))) ||
                ((tr.docChanged || tr.selectionSet) &&
                  (!tr.selection.empty || tr.selection.from !== typedEnd))
              ) {
                typedEnd = -1;
                typedChange = undefined;
                emphasisRun = undefined;
              } else {
                if (tr.docChanged) {
                  typedChange = undefined;
                  if (
                    emphasisRun &&
                    step instanceof ReplaceStep &&
                    step.from < emphasisRun.nextStart
                  ) {
                    emphasisRun = undefined;
                  }
                }
                if (tr.getMeta("blur")) emphasisRun = undefined;
              }
              if (!completions) return DecorationSet.empty;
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
            const engine = completions ? sentenceEngine(view.dom.ownerDocument.defaultView!) : null;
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
                if (
                  event.inputType === "deleteContentBackward" &&
                  !event.isComposing &&
                  event.cancelable &&
                  !event.defaultPrevented &&
                  deleteTypedText(view)
                ) {
                  event.preventDefault();
                  return true;
                }
                const insert =
                  event.inputType === "insertText" &&
                  !event.isComposing &&
                  !view.composing &&
                  event.cancelable &&
                  !event.defaultPrevented;
                const direct = insert && view.state.selection.empty;
                if (
                  direct &&
                  ch &&
                  /^[!?]$/.test(ch) &&
                  revert?.emphasis &&
                  /^[!?]+$/.test(revert.boundary) &&
                  sameThread() &&
                  view.editable &&
                  history() !== undefined
                ) {
                  event.preventDefault();
                  return emphasize(view, revert, revert.boundary + ch);
                }
                if (
                  direct &&
                  ch &&
                  revert?.boundary === "." &&
                  sameThread() &&
                  /^[a-z0-9_-]$/i.test(ch)
                ) {
                  event.preventDefault();
                  const nodes = revert.emphasis
                    ? restoreEmphasisNodes(view.state, revert, "." + ch)
                    : [view.state.schema.text(revert.original + "." + ch)];
                  view.dispatch(
                    view.state.tr
                      .replaceWith(revert.start, view.state.selection.from, nodes)
                      .setStoredMarks([]),
                  );
                  return true;
                }
                if (direct && ch && /^[ .,!?;:…—–)]$/.test(ch) && finishWord(view, ch)) {
                  event.preventDefault();
                  return true;
                }
                // A period on an unchanged word can still be followed by Send.
                const { from: at, to, empty } = view.state.selection;
                if (!empty) {
                  emphasisRun = undefined;
                  if (insert && ch && /^[a-z]$/i.test(ch)) {
                    typedStart = at;
                    typedThread = scope();
                    typedEnd = at + 1;
                    typedChange = { from: at, to, text: ch };
                  } else {
                    typedEnd = -1;
                    typedChange = undefined;
                  }
                  return false;
                }
                if (at !== typedEnd || !sameThread()) {
                  typedStart = at;
                  typedThread = scope();
                }
                typedEnd =
                  direct && ch && (/^[a-z]$/i.test(ch) || (". '’".includes(ch) && at === typedEnd))
                    ? at + 1
                    : -1;
                typedChange = typedEnd !== -1 && ch ? { from: at, to: at, text: ch } : undefined;
                return false;
              },
              keydown(view, event) {
                // Browsers can coalesce rapid left/right movement into no selection change.
                if (/^(?:Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key)) {
                  typedEnd = -1;
                  typedChange = undefined;
                  revert = undefined;
                  emphasisRun = undefined;
                }
                if (
                  event.key === "Backspace" &&
                  !event.isComposing &&
                  !view.composing &&
                  !event.metaKey &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  view.editable
                ) {
                  if (!event.shiftKey && deleteTypedText(view)) {
                    event.preventDefault();
                    return true;
                  }
                  if (!revert || revert.emphasis || !sameThread() || !view.state.selection.empty)
                    return false;
                  const current = view.state.doc.textBetween(
                    revert.start,
                    view.state.selection.from - revert.boundary.length,
                  );
                  if (current.toLowerCase() === revert.original.toLowerCase()) return false;
                  event.preventDefault();
                  const undone = revert;
                  if (
                    fixes.some((fix) => fix.anchor === undone.start && fix.word === undone.word)
                  ) {
                    fixes = fixes.filter((fix) => fix.anchor !== undone.start);
                    putBack(view, undone.word);
                  } else if (undone.local === "phrase") declinedPhrases.add(undone.word);
                  else if (undone.local === "word")
                    declinedWords.add(undone.original.replace(/\.$/, ""));
                  else rejected.add(undone.word);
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
                typedChange = undefined;
                emphasisRun = undefined;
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
