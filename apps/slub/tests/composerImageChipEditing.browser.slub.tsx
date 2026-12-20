import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { COMPOSER_CONTEXT_CLIPBOARD_MIME } from "@t3tools/shared/composerContextClipboard";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/index.css";
import "../../web/src/components/ChatView";
import { serializeEditorDoc } from "../../web/src/composer-rich-text-doc";
import { resetConfirmDialogForTests } from "../../web/src/confirmDialog";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { act, render } from "../../web/test/render";
import { setTypingHoldTimingsForTests } from "../typingHold";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

function acceptUploads(): Disposable {
  let nextId = 0;
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: `upload-${++nextId}`, relativeUrl: "/upload", expiresAt: 0 }),
  );
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]() {
      upload.mockRestore();
      status.mockRestore();
      verify[Symbol.dispose]();
      mint[Symbol.dispose]();
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function pngFile(
  name: string,
  fillStyle = "#2563eb",
  width = 40,
  height = 30,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = fillStyle;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(4, 4, Math.max(4, Math.floor(width / 3)), Math.max(4, Math.floor(height / 3)));
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return new File([blob], name, { type: "image/png" });
}

function editorElement(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  if (!el) throw new Error("Composer editor not mounted");
  return el;
}

function tiptapEditor() {
  const editor = (editorElement() as TiptapEditorHTMLElement).editor;
  if (!editor) throw new Error("Tiptap editor instance not attached to composer-editor");
  return editor;
}

function expandedImageTiles(): NodeListOf<HTMLElement> {
  return document.querySelectorAll<HTMLElement>('[data-chat-composer-expanded-image="true"]');
}

function pictureChipButtons(name?: string): HTMLButtonElement[] {
  const editor = editorElement();
  const pattern = name
    ? new RegExp(`Image attachment,\\s*${escapeRegExp(name)},`)
    : /Image attachment,/;
  return Array.from(editor.querySelectorAll<HTMLButtonElement>("button")).filter((button) => {
    const label = button.getAttribute("aria-label") ?? "";
    return pattern.test(label);
  });
}

type ImageChipLocation = { pos: number; end: number; contextId: string; label: string };

function findImageChipNode(name?: string): ImageChipLocation | null {
  const editor = tiptapEditor();
  let found: ImageChipLocation | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name !== "composer-context-reference") return true;
    if (node.attrs.kind !== "image") return true;
    const label = String(node.attrs.label ?? "");
    if (name && !label.includes(name)) return true;
    found = {
      pos,
      end: pos + node.nodeSize,
      contextId: String(node.attrs.contextId ?? ""),
      label,
    };
    return false;
  });
  return found;
}

function serializedPrompt(): string {
  return serializeEditorDoc(tiptapEditor().state.doc).value;
}

function sentMessages() {
  return dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command] : [],
  );
}

async function pasteImage(file: File, expectedTotalImages = 1) {
  const editor = editorElement();
  const data = new DataTransfer();
  data.items.add(file);
  editor.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
  await vi.waitFor(
    () => {
      expect(pictureChipButtons(file.name)).toHaveLength(1);
      expect(expandedImageTiles()).toHaveLength(expectedTotalImages);
    },
    { timeout: 6_000 },
  );
}

async function placeCaretAt(pos: number) {
  await act(async () => {
    const editor = tiptapEditor();
    editor.commands.focus();
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
  });
}

async function selectEditorRange(from: number, to: number) {
  await act(async () => {
    const editor = tiptapEditor();
    editor.commands.focus();
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
    );
  });
}

async function cutChip(name?: string): Promise<DataTransfer> {
  const chip = findImageChipNode(name);
  expect(chip).not.toBeNull();
  await selectEditorRange(chip!.pos, chip!.end);
  const clipboardData = new DataTransfer();
  await act(async () => {
    editorElement().dispatchEvent(
      new ClipboardEvent("cut", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  return clipboardData;
}

async function pasteClipboardData(clipboardData: DataTransfer) {
  await act(async () => {
    editorElement().dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
}

async function submitComposer() {
  const submitButton = editorElement()
    .closest("form")
    ?.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(submitButton).not.toBeNull();
  await userEvent.click(submitButton!);
}

function findConfirmationDialog(): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[role="alertdialog"], [role="dialog"]'),
  );
  return (
    candidates.find((dialog) => {
      const style = getComputedStyle(dialog);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        dialog.getAttribute("aria-hidden") !== "true" &&
        dialog.getBoundingClientRect().height > 0
      );
    }) ?? null
  );
}

async function waitForConfirmationDialog(): Promise<HTMLElement> {
  let dialog: HTMLElement | null = null;
  await vi.waitFor(
    () => {
      dialog = findConfirmationDialog();
      expect(dialog).not.toBeNull();
    },
    { timeout: 6_000 },
  );
  return dialog!;
}

function buttonLabel(button: HTMLButtonElement): string {
  return (button.getAttribute("aria-label") || button.textContent || "").trim();
}

function visibleDialogButtons(dialog: HTMLElement): HTMLButtonElement[] {
  return Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).filter((button) => {
    if (button.disabled) return false;
    const label = buttonLabel(button);
    return label.length > 0 && button.getBoundingClientRect().height > 0;
  });
}

async function clickDialogAction(
  dialog: HTMLElement,
  include: RegExp,
  exclude?: RegExp,
): Promise<string> {
  const buttons = visibleDialogButtons(dialog);
  const match = buttons.find((button) => {
    const label = buttonLabel(button);
    return include.test(label) && !(exclude?.test(label) ?? false);
  });
  const available = buttons.map(buttonLabel);
  expect(
    match,
    `Expected dialog action matching ${include}${exclude ? ` (excluding ${exclude})` : ""}; found buttons: ${JSON.stringify(available)}`,
  ).toBeDefined();
  const matchedLabel = buttonLabel(match!);
  await userEvent.click(match!);
  return matchedLabel;
}

async function waitForDialogToClose() {
  await vi.waitFor(() => expect(findConfirmationDialog()).toBeNull(), { timeout: 6_000 });
}

async function mountComposerThread(name: string) {
  await using stack = new AsyncDisposableStack();
  appAtomRegistry.reset();
  resetConfirmDialogForTests();
  const thread = threadWithHistory(name, 1);
  stack.use(installFakeEnvironment([thread], { acceptCommands: true }));
  stack.use(acceptUploads());
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1440, 900);
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  const scope = stack.move();
  return {
    editor,
    thread,
    [Symbol.asyncDispose]: () => scope.disposeAsync(),
  };
}

beforeEach(() => {
  setTypingHoldTimingsForTests({ graceMs: 0, typingIdleMs: 0, maxMs: 0 });
});

afterEach(() => {
  resetConfirmDialogForTests();
  setTypingHoldTimingsForTests();
});

describe("composer Picture chip editing", () => {
  it("confirms direct Backspace deletion of a Picture chip and restores chip + image on Cancel", async () => {
    await using _fixture = await mountComposerThread("picture-delete-cancel");

    await userEvent.keyboard("before ");
    await pasteImage(await pngFile("keep-me.png", "#1d4ed8"), 1);
    await userEvent.keyboard("after");

    const chip = findImageChipNode("keep-me.png");
    expect(chip).not.toBeNull();
    await placeCaretAt(chip!.end);
    await userEvent.keyboard("{Backspace}");

    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(dialog, /^cancel$/i);
    await waitForDialogToClose();

    await vi.waitFor(() => {
      expect(pictureChipButtons("keep-me.png")).toHaveLength(1);
      expect(expandedImageTiles()).toHaveLength(1);
    });
    expect(serializedPrompt()).toMatch(/before/i);
    expect(serializedPrompt()).toContain("after");

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("keep-me.png");
    expect(sentMessages()[0]?.text).toMatch(/before/i);
    expect(sentMessages()[0]?.text).toContain("after");
  });

  it("removes Picture chip and image from draft and send payload when direct delete is confirmed", async () => {
    await using _fixture = await mountComposerThread("picture-delete-confirm");

    await userEvent.keyboard("before ");
    await pasteImage(await pngFile("remove-me.png", "#dc2626"), 1);
    await userEvent.keyboard("after");

    const chip = findImageChipNode("remove-me.png");
    expect(chip).not.toBeNull();
    // Forward-delete from immediately before the inline Picture atom.
    await placeCaretAt(chip!.pos);
    await userEvent.keyboard("{Delete}");

    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(dialog, /confirm|remove|delete/i, /^cancel$/i);
    await waitForDialogToClose();

    await vi.waitFor(() => {
      expect(pictureChipButtons("remove-me.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(0);
    expect(sentMessages()[0]?.text).not.toContain("remove-me.png");
    expect(sentMessages()[0]?.text).toMatch(/before/i);
    expect(sentMessages()[0]?.text).toContain("after");
  });

  it("restores a confirmed-deleted Picture chip and image on Undo", async () => {
    await using _fixture = await mountComposerThread("picture-delete-undo");

    await userEvent.keyboard("start ");
    await pasteImage(await pngFile("undo-me.png", "#059669"), 1);
    await userEvent.keyboard("end");

    const chip = findImageChipNode("undo-me.png");
    expect(chip).not.toBeNull();
    await placeCaretAt(chip!.end);
    await userEvent.keyboard("{Backspace}");

    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(dialog, /confirm|remove|delete/i, /^cancel$/i);
    await waitForDialogToClose();

    await vi.waitFor(() => {
      expect(pictureChipButtons("undo-me.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });

    await act(async () => {
      tiptapEditor().commands.undo();
    });

    await vi.waitFor(
      () => {
        expect(pictureChipButtons("undo-me.png")).toHaveLength(1);
        expect(expandedImageTiles()).toHaveLength(1);
      },
      { timeout: 6_000 },
    );

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("undo-me.png");
  });

  it("silently detaches on Cut and moves the Picture chip on Paste at another caret without duplicates", async () => {
    await using _fixture = await mountComposerThread("picture-cut-paste-move");

    await userEvent.keyboard("first ");
    await pasteImage(await pngFile("move-me.png", "#7c3aed"), 1);
    await userEvent.keyboard("second");

    const beforeCutPrompt = serializedPrompt().toLowerCase();
    expect(beforeCutPrompt.indexOf("move-me.png")).toBeGreaterThan(
      beforeCutPrompt.indexOf("first"),
    );
    expect(beforeCutPrompt.indexOf("move-me.png")).toBeLessThan(beforeCutPrompt.indexOf("second"));

    const contextId = findImageChipNode("move-me.png")?.contextId;
    expect(contextId).toBeTruthy();
    const clipboardData = await cutChip("move-me.png");

    // Cut must detach silently without opening a confirmation dialog.
    await vi.waitFor(() => {
      expect(pictureChipButtons("move-me.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(findConfirmationDialog()).toBeNull();
    expect(clipboardData.getData("text/plain")).toContain("move-me.png");
    expect(
      clipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME) || clipboardData.getData("text/html"),
    ).toBeTruthy();

    // Move caret to end (after "second") and paste.
    const docEnd = tiptapEditor().state.doc.content.size - 1;
    await placeCaretAt(docEnd);
    await userEvent.keyboard(" ");
    await pasteClipboardData(clipboardData);

    await vi.waitFor(
      () => {
        expect(pictureChipButtons("move-me.png")).toHaveLength(1);
        expect(expandedImageTiles()).toHaveLength(1);
      },
      { timeout: 6_000 },
    );

    const afterPastePrompt = serializedPrompt();
    expect(findImageChipNode("move-me.png")?.contextId).toBe(contextId);
    expect(afterPastePrompt.indexOf("move-me.png")).toBeGreaterThan(
      afterPastePrompt.indexOf("second"),
    );

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(findConfirmationDialog()).toBeNull();
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    const sentText = sentMessages()[0]?.text ?? "";
    expect(sentText.indexOf("move-me.png")).toBeGreaterThan(sentText.indexOf("second"));
  });

  it("preserves sibling Picture chips when moving one chip via Cut and Paste", async () => {
    await using _fixture = await mountComposerThread("picture-cut-paste-siblings");

    await userEvent.keyboard("alpha ");
    await pasteImage(await pngFile("one.png", "#0284c7", 40, 30), 1);
    await userEvent.keyboard("beta ");
    await pasteImage(await pngFile("two.png", "#ea580c", 48, 32), 2);
    await userEvent.keyboard("gamma");

    const clipboardData = await cutChip("one.png");

    await vi.waitFor(() => {
      expect(pictureChipButtons("one.png")).toHaveLength(0);
      expect(pictureChipButtons("two.png")).toHaveLength(1);
      expect(expandedImageTiles()).toHaveLength(1);
    });
    expect(findConfirmationDialog()).toBeNull();

    const docEnd = tiptapEditor().state.doc.content.size - 1;
    await placeCaretAt(docEnd);
    await userEvent.keyboard(" ");
    await pasteClipboardData(clipboardData);

    await vi.waitFor(() => {
      expect(pictureChipButtons("one.png")).toHaveLength(1);
      expect(pictureChipButtons("two.png")).toHaveLength(1);
      expect(expandedImageTiles()).toHaveLength(2);
    });

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(2);
    const sentText = sentMessages()[0]?.text ?? "";
    expect(sentText.indexOf("two.png")).toBeLessThan(sentText.indexOf("one.png"));
  });

  it("keeps both pictures visible when a new image file is pasted over a selected chip", async () => {
    await using _fixture = await mountComposerThread("picture-paste-file-over-chip");

    await userEvent.keyboard("compare ");
    await pasteImage(await pngFile("original-picture.png", "#9a3412"), 1);
    const original = findImageChipNode("original-picture.png")!;
    await selectEditorRange(original.pos, original.end);
    await pasteImage(await pngFile("new-picture.png", "#1d4ed8"), 2);

    expect(findConfirmationDialog()).toBeNull();
    expect(pictureChipButtons("original-picture.png")).toHaveLength(1);
    expect(pictureChipButtons("new-picture.png")).toHaveLength(1);
  });

  it("confirms replacing another Picture before pasting a cut chip", async () => {
    await using _fixture = await mountComposerThread("picture-paste-replacement");

    await userEvent.keyboard("compare ");
    await pasteImage(await pngFile("cut-picture.png", "#9a3412"), 1);
    await pasteImage(await pngFile("selected-picture.png", "#1d4ed8"), 2);
    const cut = await cutChip("cut-picture.png");

    const replaceSelectedPicture = async () => {
      const chip = findImageChipNode("selected-picture.png")!;
      await selectEditorRange(chip.pos, chip.end);
      await pasteClipboardData(cut);
      return waitForConfirmationDialog();
    };
    await clickDialogAction(await replaceSelectedPicture(), /^cancel$/i);
    await waitForDialogToClose();
    expect(pictureChipButtons("selected-picture.png")).toHaveLength(1);
    expect(pictureChipButtons("cut-picture.png")).toHaveLength(0);
    expect(expandedImageTiles()).toHaveLength(1);

    await clickDialogAction(await replaceSelectedPicture(), /confirm|remove|delete/i, /^cancel$/i);
    await vi.waitFor(() => {
      expect(pictureChipButtons("selected-picture.png")).toHaveLength(0);
      expect(pictureChipButtons("cut-picture.png")).toHaveLength(1);
      expect(expandedImageTiles()).toHaveLength(1);
    });
    await waitForDialogToClose();
    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("cut-picture.png");
    expect(sentMessages()[0]?.text).not.toContain("selected-picture.png");
  });

  it("restores a silently cut Picture chip and image on Undo and sends without an unpasted-cut warning", async () => {
    await using _fixture = await mountComposerThread("picture-cut-undo");

    await userEvent.keyboard("before ");
    await pasteImage(await pngFile("cut-undo.png", "#0d9488"), 1);
    await userEvent.keyboard("after");

    await cutChip("cut-undo.png");
    await vi.waitFor(() => {
      expect(pictureChipButtons("cut-undo.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });
    expect(findConfirmationDialog()).toBeNull();

    await act(async () => {
      tiptapEditor().commands.undo();
    });

    await vi.waitFor(
      () => {
        expect(pictureChipButtons("cut-undo.png")).toHaveLength(1);
        expect(expandedImageTiles()).toHaveLength(1);
      },
      { timeout: 6_000 },
    );

    await submitComposer();
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(findConfirmationDialog()).toBeNull();
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("cut-undo.png");
  });

  it("offers reattach, continue without, and cancel when submitting an unpasted cut Picture; Cancel aborts send with no hidden images", async () => {
    await using _fixture = await mountComposerThread("picture-cut-submit-cancel");

    await userEvent.keyboard("draft ");
    await pasteImage(await pngFile("cut-cancel.png", "#0f766e"), 1);
    await userEvent.keyboard("note");

    await cutChip("cut-cancel.png");
    await vi.waitFor(() => {
      expect(pictureChipButtons("cut-cancel.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });
    expect(findConfirmationDialog()).toBeNull();

    await submitComposer();
    const dialog = await waitForConfirmationDialog();
    const labels = visibleDialogButtons(dialog).map(buttonLabel);
    expect(
      labels.length,
      `Expected 3 choices in dialog, got ${JSON.stringify(labels)}`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      labels.some(
        (label) => /reattach|attach|restore|include/i.test(label) && !/without/i.test(label),
      ),
    ).toBe(true);
    expect(
      labels.some(
        (label) =>
          /continue|without|send anyway|drop|skip/i.test(label) &&
          !/reattach|attach again|restore/i.test(label),
      ),
    ).toBe(true);
    expect(labels.some((label) => /^cancel$/i.test(label))).toBe(true);

    await clickDialogAction(dialog, /^cancel$/i);
    await waitForDialogToClose();

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(sentMessages()).toHaveLength(0);
    expect(pictureChipButtons("cut-cancel.png")).toHaveLength(0);
    expect(expandedImageTiles()).toHaveLength(0);
    expect(serializedPrompt()).toMatch(/draft/i);
    expect(serializedPrompt()).toContain("note");
  });

  it("sends the remaining picture when only the cut picture is omitted", async () => {
    await using _fixture = await mountComposerThread("picture-cut-omit-one");

    await userEvent.keyboard("compare ");
    await pasteImage(await pngFile("keep.png", "#0284c7", 40, 30), 1);
    await userEvent.keyboard("and ");
    await pasteImage(await pngFile("omit.png", "#ea580c", 48, 32), 2);
    await cutChip("omit.png");
    await vi.waitFor(() => expect(expandedImageTiles()).toHaveLength(1));
    await submitComposer();
    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(dialog, /send without/i);
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("keep.png");
    expect(sentMessages()[0]?.text).not.toContain("omit.png");
  });

  it("sends without hidden images when choosing continue without on an unpasted cut Picture", async () => {
    await using _fixture = await mountComposerThread("picture-cut-submit-without");

    await userEvent.keyboard("plain ");
    await pasteImage(await pngFile("cut-drop.png", "#be123c"), 1);
    await userEvent.keyboard("message");

    await cutChip("cut-drop.png");
    await vi.waitFor(() => {
      expect(pictureChipButtons("cut-drop.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });

    await submitComposer();
    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(
      dialog,
      /continue|without|send anyway|drop|skip/i,
      /reattach|attach again|restore|^cancel$/i,
    );
    await waitForDialogToClose();

    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(0);
    expect(sentMessages()[0]?.text).not.toContain("cut-drop.png");
    expect(sentMessages()[0]?.text).toMatch(/plain/i);
    expect(sentMessages()[0]?.text).toContain("message");
  });

  it("restores the image without duplicates when choosing reattach on an unpasted cut Picture", async () => {
    await using _fixture = await mountComposerThread("picture-cut-submit-reattach");

    await userEvent.keyboard("bring ");
    await pasteImage(await pngFile("cut-reattach.png", "#4338ca"), 1);
    await userEvent.keyboard("back");

    await cutChip("cut-reattach.png");
    await vi.waitFor(() => {
      expect(pictureChipButtons("cut-reattach.png")).toHaveLength(0);
      expect(expandedImageTiles()).toHaveLength(0);
    });

    await submitComposer();
    const dialog = await waitForConfirmationDialog();
    await clickDialogAction(dialog, /reattach|attach|restore|include/i, /without|^cancel$/i);
    await waitForDialogToClose();

    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()).toHaveLength(1);
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
    expect(sentMessages()[0]?.text).toContain("cut-reattach.png");
  });

  it("lets the user reattach and send when the cut Picture was the only content", async () => {
    await using _fixture = await mountComposerThread("picture-cut-empty-draft");

    await userEvent.keyboard("temporary text ");
    await pasteImage(await pngFile("only-picture.png", "#065f46"), 1);
    const chip = findImageChipNode("only-picture.png")!;
    await selectEditorRange(1, chip.pos);
    await userEvent.keyboard("{Backspace}");
    await cutChip("only-picture.png");
    expect(serializedPrompt().trim()).toBe("");

    await submitComposer();
    const dialog = await waitForConfirmationDialog();
    expect(visibleDialogButtons(dialog).map((button) => button.textContent?.trim())).toEqual([
      "Cancel",
      "Reattach and send",
    ]);
    await clickDialogAction(dialog, /reattach/i);
    await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
    expect(sentMessages()[0]?.attachments).toHaveLength(1);
  });

  it("keeps unpasted-cut confirmation truthful when the clipboard changes outside the composer and never reads external clipboard", async () => {
    await using _fixture = await mountComposerThread("picture-cut-external-clipboard");

    const readTextSpy =
      navigator.clipboard && typeof navigator.clipboard.readText === "function"
        ? vi.spyOn(navigator.clipboard, "readText")
        : null;
    const readSpy =
      navigator.clipboard && typeof navigator.clipboard.read === "function"
        ? vi.spyOn(navigator.clipboard, "read")
        : null;

    try {
      await userEvent.keyboard("check ");
      await pasteImage(await pngFile("external-clip.png", "#9333ea"), 1);
      await userEvent.keyboard("status");

      await cutChip("external-clip.png");
      await vi.waitFor(() => {
        expect(pictureChipButtons("external-clip.png")).toHaveLength(0);
        expect(expandedImageTiles()).toHaveLength(0);
      });

      // Simulate clipboard activity outside the composer: a copy outside the editor plus window focus change.
      const externalCopy = new DataTransfer();
      externalCopy.setData("text/plain", "unrelated external text");
      document.body.dispatchEvent(
        new ClipboardEvent("copy", {
          clipboardData: externalCopy,
          bubbles: true,
          cancelable: true,
        }),
      );
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));

      await submitComposer();
      const dialog = await waitForConfirmationDialog();
      const dialogText = (dialog.textContent ?? "").replace(/\s+/g, " ").trim();

      // Must not assert unconditionally that the cut attachment is still on the user's clipboard.
      expect(dialogText).not.toMatch(
        /(?<!may\s|might\s)\bstill\s+(?:on|in)\s+(?:your|the)\s+clipboard\b/i,
      );
      expect(dialogText).not.toMatch(/\b(?:is|are|'s)\s+on\s+(?:your|the)\s+clipboard\b/i);
      if (readTextSpy) expect(readTextSpy).not.toHaveBeenCalled();
      if (readSpy) expect(readSpy).not.toHaveBeenCalled();

      await clickDialogAction(
        dialog,
        /continue|without|send anyway|drop|skip/i,
        /reattach|attach again|restore|^cancel$/i,
      );
      await waitForDialogToClose();

      await vi.waitFor(() => expect(sentMessages()).toHaveLength(1), { timeout: 6_000 });
      expect(sentMessages()[0]?.attachments).toHaveLength(0);
      expect(sentMessages()[0]?.text).not.toContain("external-clip.png");
    } finally {
      readTextSpy?.mockRestore();
      readSpy?.mockRestore();
    }
  });
});
