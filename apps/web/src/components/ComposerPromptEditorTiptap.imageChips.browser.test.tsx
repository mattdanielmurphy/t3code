import { createElement, createRef } from "react";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";

import type { ComposerImageAttachment } from "../composerDraftStore";
import { formatInlineContextReference } from "../lib/composerContextReferences";
import { imageContextReference } from "../lib/composerContextRecords";
import { composerContextRecordsFromDraft } from "./composerContextPresentation";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

function image(id: string): ComposerImageAttachment {
  return {
    type: "image",
    id,
    name: "image.png",
    mimeType: "image/png",
    sizeBytes: 10,
    previewUrl: "blob:test",
    file: new File(["x"], "image.png", { type: "image/png" }),
  };
}

it("resolves every inline image chip in a draft with text between the images", async () => {
  const images = [
    image("0b8f2a54-6d1e-4b1c-9d0a-5d3a1c7e9f01"),
    image("1c9a3b65-7e2f-4c2d-8e1b-6e4b2d8fa012"),
    image("2dab4c76-8f30-4d3e-9f2c-7f5c3e90b123"),
  ];
  const value = images
    .map((entry) => `some text ${formatInlineContextReference(imageContextReference(entry))} more`)
    .join("\n\nand then ");

  const props = (records: ReturnType<typeof composerContextRecordsFromDraft>) => ({
    editorRef: createRef<ComposerPromptEditorHandle>(),
    value,
    cursor: value.length,
    richTextEnabled: true,
    contextRecords: records,
    skills: [],
    disabled: false,
    placeholder: "",
    onChange: () => {},
    onPaste: () => {},
    onCommandKeyDown: () => false,
  });
  await using screen = await render(
    createElement(
      ComposerPromptEditor,
      props(composerContextRecordsFromDraft({ terminalContexts: [], images: [] })),
    ),
  );
  const chipElements = () => [
    ...screen.container.querySelectorAll(".node-composer-context-reference"),
  ];
  const unresolved = () => screen.container.querySelectorAll("[data-context-unresolved]").length;
  await expect.poll(() => chipElements().length).toBe(3);
  expect(unresolved()).toBe(3);
  await screen.rerender(
    createElement(
      ComposerPromptEditor,
      props(composerContextRecordsFromDraft({ terminalContexts: [], images })),
    ),
  );
  await expect.poll(unresolved).toBe(0);
});
