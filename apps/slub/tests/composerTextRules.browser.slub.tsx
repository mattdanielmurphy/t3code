import type { Editor } from "@tiptap/core";
import { useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../../web/src/components/ComposerPromptEditorTiptap";
import { act, render } from "../../web/test/render";

function Composer({ textMode }: { textMode?: "prose" | "plain" | "code" }) {
  const [draft, setDraft] = useState({ value: "", cursor: 0 });
  return (
    <ComposerPromptEditorTiptap
      editorRef={useRef<ComposerPromptEditorHandle>(null)}
      {...draft}
      {...{ textMode }}
      richTextEnabled
      contextRecords={new Map()}
      skills={[]}
      disabled={false}
      placeholder=""
      onChange={(value, cursor) => setDraft({ value, cursor })}
      onPaste={() => {}}
    />
  );
}

function editorIn(container: HTMLElement) {
  const element = container.querySelector<HTMLElement & { editor: Editor }>(".tiptap");
  if (!element) throw new Error("Missing editor");
  return element.editor;
}

it("turns typed arrows into symbols in the main composer, and Undo brings back what was typed", async () => {
  await using screen = await render(<Composer />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  await userEvent.keyboard("a ->");
  expect(editor.getText()).toBe("a →");
  await act(async () => {
    editor.commands.undo();
  });
  expect(editor.getText()).toBe("a ->");
  await act(async () => {
    editor.commands.setContent("");
  });
  await userEvent.keyboard("x <- y and p->q");
  expect(editor.getText()).toBe("x ← y and p->q");
});

it("leaves composition (IME, dictation), paste and plain mode alone", async () => {
  await using screen = await render(<Composer />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  await cdp().send("Input.imeSetComposition", { text: "a ->", selectionStart: 4, selectionEnd: 4 });
  await cdp().send("Input.insertText", { text: "a ->" });
  expect(editor.getText()).toBe("a ->");
  await act(async () => {
    editor.commands.setContent("");
  });
  await cdp().send("Input.insertText", { text: "pasted -> text" });
  expect(editor.getText()).toBe("pasted -> text");

  await using plain = await render(<Composer textMode="plain" />);
  const literal = editorIn(plain.container);
  await userEvent.click(literal.view.dom);
  await userEvent.keyboard("a -> b");
  expect(literal.getText()).toBe("a -> b");
});
