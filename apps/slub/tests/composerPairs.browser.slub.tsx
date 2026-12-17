import type { Editor } from "@tiptap/core";
import { useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../../web/src/components/ComposerPromptEditorTiptap";
import { act, render } from "../../web/test/render";

function Composer({ initial = "" }) {
  const [draft, setDraft] = useState({ value: initial, cursor: initial.length });
  return (
    <>
      <output>{draft.value}</output>
      <ComposerPromptEditorTiptap
        editorRef={useRef<ComposerPromptEditorHandle>(null)}
        {...draft}
        richTextEnabled
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={(value, cursor) => setDraft({ value, cursor })}
        onPaste={() => {}}
      />
    </>
  );
}

function editorIn(container: HTMLElement) {
  const element = container.querySelector<HTMLElement & { editor: Editor }>(".tiptap");
  if (!element) throw new Error("Missing editor");
  return element.editor;
}

it("pairs typed delimiters, steps over the matching closer and removes empty pairs", async () => {
  await using screen = await render(<Composer />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  for (const pair of ['""', "''", "()", "[]", "{}", "``"]) {
    const open = pair[0]!;
    const keys = open === "[" || open === "{" ? open + open : open;
    await userEvent.keyboard(keys);
    expect(editor.getText()).toBe(pair);
    expect(editor.state.selection.from).toBe(2);
    await userEvent.keyboard("{Backspace}");
    expect(editor.getText()).toBe("");
  }
  await userEvent.keyboard('("don\'t")!');
  expect(editor.getText()).toBe('("don\'t")!');
  await userEvent.keyboard(" 'don't'!");
  expect(editor.getText()).toBe(`("don't")! 'don't'!`);
});

it("keeps a pair in one undo step and preserves the original selection when wrapping", async () => {
  await using screen = await render(<Composer initial="say hello" />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  await act(async () => {
    editor.commands.setTextSelection({ from: 5, to: 10 });
  });
  await userEvent.keyboard('"');
  expect(editor.getText()).toBe('say "hello"');
  expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe(
    "hello",
  );
  await act(async () => {
    editor.commands.undo();
  });
  expect(editor.getText()).toBe("say hello");
  await act(async () => {
    editor.commands.setTextSelection("say hello".length + 1);
  });
  await userEvent.keyboard("(");
  expect(editor.getText()).toBe("say hello()");
  await act(async () => {
    editor.commands.undo();
  });
  expect(editor.getText()).toBe("say hello");
});

it("leaves paste, dictation, IME and replacement edits to the editor", async () => {
  await using screen = await render(<Composer />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  for (const options of [
    { inputType: "insertFromPaste", data: "(" },
    { inputType: "insertFromDictation", data: "(" },
    { inputType: "insertReplacementText", data: "(" },
    { inputType: "insertText", data: "()" },
    { inputType: "insertText", data: "(", isComposing: true },
    { inputType: "insertCompositionText", data: "(" },
  ]) {
    const event = new InputEvent("beforeinput", { bubbles: true, cancelable: true, ...options });
    expect(editor.view.dom.dispatchEvent(event)).toBe(true);
  }
  expect(editor.getText()).toBe("");
  await act(async () => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "(");
    editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  });
  expect(editor.getText()).toBe("(");
  await act(async () => {
    editor.commands.undo();
  });
  await userEvent.keyboard("don't say dogs' names or 6\" yet");
  expect(editor.getText()).toBe("don't say dogs' names or 6\" yet");
});

it("types literal quotes and brackets inside backticks and resumes pairing outside", async () => {
  await using screen = await render(<Composer />);
  const editor = editorIn(screen.container);
  await userEvent.click(editor.view.dom);
  let expected = "";
  for (const text of ["`'`", ' `"`', " `(`", " `what's '`"]) {
    await userEvent.keyboard(text);
    expected += text;
    expect(screen.container.querySelector("output")?.textContent).toBe(expected);
  }
  await userEvent.keyboard(" (");
  expect(editor.getText()).toContain("()");
});
