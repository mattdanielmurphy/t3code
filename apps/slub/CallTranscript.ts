import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const callTranscriptKey = new PluginKey<string>("slubCallTranscript");

// A call sends its own turns. Show the words at the caret without adding them
// to the document, undo history, clipboard or persistent draft.
export const callTranscriptExtension = Extension.create({
  name: "slubCallTranscript",
  addProseMirrorPlugins() {
    return [
      new Plugin<string>({
        key: callTranscriptKey,
        state: {
          init: () => "",
          apply: (transaction, previous) => transaction.getMeta(callTranscriptKey) ?? previous,
        },
        props: {
          decorations(state) {
            const text = callTranscriptKey.getState(state);
            if (!text) return DecorationSet.empty;
            const { $head, $to } = state.selection;
            const position = $head.parent.inlineContent ? $head.pos : $to.end();
            const before = state.doc.textBetween(Math.max(0, position - 1), position);
            const after = state.doc.textBetween(
              position,
              Math.min(position + 1, state.doc.content.size),
            );
            const displayText =
              (before && !/\s/.test(before) ? " " : "") +
              text +
              (after && !/\s/.test(after) ? " " : "");
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                position,
                (view) => {
                  const span = view.dom.ownerDocument.createElement("span");
                  span.dataset.callTranscript = "";
                  span.contentEditable = "false";
                  span.className =
                    "pointer-events-none break-words whitespace-pre-wrap text-muted-foreground";
                  span.textContent = displayText;
                  return span;
                },
                { key: displayText, side: 1, ignoreSelection: true },
              ),
            ]);
          },
        },
      }),
    ];
  },
});
