import type { Editor } from "@tiptap/core";
import { closeHistory, isHistoryTransaction, undo } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { msg, useGT } from "gt-react";
import { useState } from "react";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { Switch } from "../web/src/components/ui/switch";
import { toastManager } from "../web/src/components/ui/toast";
import { m } from "../web/src/i18n/messages";
import { fillerOffsets, fillerRemoval } from "./fillerFeedbackContract";

const preference = "slub.fillerFeedback";
function enabled() {
  try {
    return localStorage.getItem(preference) === "on";
  } catch {
    return false;
  }
}

export function FillerFeedbackSetting() {
  const gt = useGT();
  const [checked, setChecked] = useState(enabled);
  const label = gt("Flag “I think”");
  return (
    <SettingsRow
      title={label}
      description={gt(
        "Offer to remove “I think” when you type or dictate. On Mac, Trackpad Mixer also gives a gentle cue.",
      )}
      control={
        <Switch
          aria-label={label}
          checked={checked}
          onCheckedChange={(value) => {
            localStorage.setItem(preference, value ? "on" : "off");
            setChecked(value);
          }}
        />
      }
    />
  );
}

function phrases(doc: Node) {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isTextblock) return;
    const text = node.textBetween(0, node.content.size, "", "\uFFFC");
    for (const offset of fillerOffsets(text)) {
      const from = pos + 1 + offset;
      if (
        !doc
          .resolve(from)
          .marks()
          .some((mark) => mark.type.spec.code)
      )
        found.push(from);
    }
    return false;
  });
  return found;
}

type Suggestion = { doc: Node; from: number; toast: string };
const suggestions = new WeakMap<Editor, Suggestion>();
const removals = new WeakMap<Editor, { doc: Node; toast: string }>();

export function checkFiller(editor: Editor, tr: Transaction) {
  if (!tr.docChanged) return;
  const removed = removals.get(editor);
  if (removed) {
    if (tr.getMeta("dictation") && removed.doc === tr.before) {
      removed.doc = tr.doc;
    } else {
      removals.delete(editor);
      toastManager.close(removed.toast);
    }
  }
  if (!enabled()) return;
  const active = suggestions.get(editor);
  const before = phrases(tr.before);
  const after = phrases(tr.doc);
  if (active) {
    const at = after[before.indexOf(active.from)];
    if (active.doc === tr.before && at !== undefined && before.length === after.length) {
      active.doc = tr.doc;
      active.from = at;
    } else {
      suggestions.delete(editor);
      toastManager.close(active.toast);
    }
  }
  if (
    after.length <= before.length ||
    isHistoryTransaction(tr) ||
    tr.getMeta("preventUpdate") ||
    tr.getMeta("paste") ||
    tr.getMeta("uiEvent") === "drop" ||
    (!tr.getMeta("dictation") && !editor.isFocused)
  )
    return;
  const existing = new Set(before.map((from) => tr.mapping.map(from)));
  const from = after.find((at) => !existing.has(at));
  if (from === undefined) return;
  (window as Window & { slubFillerCue?: () => void }).slubFillerCue?.();
  const toast = toastManager.add({
    title: m(msg("Keep “I think”?")),
    actionProps: {
      children: m(msg("Remove")),
      onClick: () => {
        const current = suggestions.get(editor);
        if (
          current?.toast !== toast ||
          !enabled() ||
          editor.isDestroyed ||
          !editor.isEditable ||
          current.doc !== editor.state.doc
        )
          return;
        suggestions.delete(editor);
        toastManager.close(toast);
        const point = current.doc.resolve(current.from);
        const text = point.parent.textBetween(0, point.parent.content.size, "", "\uFFFC");
        const range = fillerRemoval(text, point.parentOffset);
        if (!range) return;
        const view = editor.view;
        view.dispatch(
          closeHistory(view.state.tr)
            .delete(point.start() + range.start, point.start() + range.end)
            .setMeta("filler", true),
        );
        view.dispatch(closeHistory(view.state.tr));
        const confirmation = toastManager.add({
          title: m(msg("Removed “I think”")),
          actionProps: {
            children: m(msg("Undo")),
            onClick: () => {
              const removal = removals.get(editor);
              if (removal?.toast !== confirmation) return;
              removals.delete(editor);
              if (!editor.isDestroyed && editor.isEditable && view.state.doc === removal.doc)
                undo(view.state, view.dispatch);
              toastManager.close(confirmation);
            },
          },
        });
        removals.set(editor, { doc: view.state.doc, toast: confirmation });
      },
    },
  });
  suggestions.set(editor, { doc: tr.doc, from, toast });
}
