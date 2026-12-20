import { isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { insideCode, proseWord } from "./composerProse";
import rules from "./proseRules.json" with { type: "json" };

const phrases = new Map(
  Object.entries(rules.shortcuts)
    .map(([key, phrase]) => [phrase.toLowerCase(), key] as const)
    .filter(
      ([phrase, key]) =>
        phrase
          .split(" ")
          .map((word) => word[0])
          .join("") === key && key.length > 1,
    ),
);

export function shortcutInitials(line: string) {
  const source = line.replace(/[ ,.!?:;]$/, "");
  if (!proseWord(source)) return [];
  const words = Array.from(source.toLowerCase().replaceAll("’", "'").matchAll(/\S+/g)).slice(-9);
  for (let i = 0; i < words.length - 1; i++) {
    const phrase = words.slice(i);
    const key = phrases.get(phrase.map((word) => word[0]).join(" "));
    if (key) return phrase.map((word) => ({ index: word.index, key }));
  }
  return [];
}

// Decorations are separate from both authored formatting and the Tab completion widget.
export function shortcutDiscovery(history: () => string | undefined) {
  return new Plugin<DecorationSet>({
    state: {
      init: () => DecorationSet.empty,
      apply(tr, previous, old) {
        const { $from, empty } = tr.selection;
        if (tr.getMeta("blur") || !empty || (tr.selectionSet && !tr.docChanged))
          return DecorationSet.empty;
        if (!tr.docChanged) return previous;
        if (
          tr.getMeta("paste") ||
          tr.getMeta("preventUpdate") ||
          tr.getMeta("composition") != null ||
          isHistoryTransaction(tr) ||
          $from.pos !== old.selection.from + 1 ||
          $from.parent.type.name !== "paragraph" ||
          $from.parentOffset !== $from.parent.content.size ||
          $from.marks().length ||
          history() === undefined
        )
          return DecorationSet.empty;
        const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
        if (insideCode(before)) return DecorationSet.empty;
        const line = before.slice(before.lastIndexOf("\n") + 1);
        const start = $from.pos - line.length;
        return DecorationSet.create(
          tr.doc,
          shortcutInitials(line).map(({ index, key }) =>
            Decoration.inline(start + index, start + index + 1, { "data-slub-shortcut": key }),
          ),
        );
      },
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}
