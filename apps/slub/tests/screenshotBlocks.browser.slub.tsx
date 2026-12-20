import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS, type SnapShotSource } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import {
  useComposerDraftStore,
  type ComposerImageAttachment,
} from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { setAppearanceMode, setTheme } from "../../web/src/hooks/useTheme";
import { readAttachmentUpload } from "../../web/src/lib/attachmentUploadQueue";
import { imageContextReference } from "../../web/src/lib/composerContextRecords";
import { formatInlineContextReference } from "../../web/src/lib/composerContextReferences";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { DEFAULT_TYPING_HOLD_TIMINGS } from "../typingHold";

it("opens draft screenshots in the shared canvas and saves markup to the selected attachment", async () => {
  const thread = threadWithHistory("screenshot-markup", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptUploads();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1240, 900);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const snapshot = await makeSnapShotImage(1, { appName: "Finder", windowTitle: "Downloads" });
  const { source: _source, ...thumbnail } = await makeSnapShotImage(2, {
    appName: "Safari",
    windowTitle: "Docs",
  });
  const store = useComposerDraftStore.getState();
  store.addImages(target, [snapshot, thumbnail]);
  using _draft = {
    [Symbol.dispose]() {
      store.removeImage(target, snapshot.id);
      store.removeImage(target, thumbnail.id);
    },
  };

  const dialog = (image: ComposerImageAttachment) =>
    page.getByRole("dialog", { name: `Mark up ${image.name}` });
  await userEvent.click(page.getByRole("button", { name: `Preview ${thumbnail.name}` }));
  await expect.element(dialog(thumbnail)).toBeVisible();
  await userEvent.click(dialog(thumbnail).getByRole("button", { name: "Cancel" }));
  expect(store.getComposerDraft(target)?.images[1]?.file).toBe(thumbnail.file);
  await userEvent.click(page.getByRole("button", { name: `Preview ${snapshot.name}` }));
  const preview = dialog(snapshot);
  const viewport = preview.getByRole("region", { name: "Design canvas" });
  const image = preview.getByRole("img", { name: snapshot.name });
  await expect.element(image).toBeVisible();
  const imageBox = () => image.element().getBoundingClientRect();
  const fit = imageBox();
  const wheel = (init: WheelEventInit) =>
    viewport.element().dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: fit.left + fit.width / 2,
        clientY: fit.top + fit.height / 2,
        ...init,
      }),
    );
  expect(wheel({ ctrlKey: true, deltaY: -30 })).toBe(false);
  await expect.poll(() => imageBox().width).toBeGreaterThan(fit.width * 1.3);
  const zoomed = imageBox();
  expect(wheel({ deltaX: 24, deltaY: -19 })).toBe(false);
  await expect.poll(() => imageBox().left).toBeCloseTo(zoomed.left - 24, 0);
  expect(imageBox().top).toBeCloseTo(zoomed.top + 19, 0);

  await userEvent.click(preview.getByRole("button", { name: "Reset zoom" }));
  await userEvent.click(preview.getByRole("button", { name: "Region" }));
  const viewportBox = viewport.element().getBoundingClientRect();
  const position = (x: number, y: number) => {
    const rect = imageBox();
    return {
      x: rect.left - viewportBox.left + (x * rect.width) / 320,
      y: rect.top - viewportBox.top + (y * rect.height) / 180,
    };
  };
  await userEvent.hover(viewport, { position: position(80, 60), force: true });
  await commands.pointerDown();
  try {
    await userEvent.hover(viewport, { position: position(240, 155), force: true });
  } finally {
    await commands.pointerUp();
  }
  expect(preview.element().querySelector("[data-design-region]")).not.toBeNull();
  await page.screenshot({ path: "../../slub/tmp/screenshot-blocks/composer-markup.png" });
  await userEvent.click(preview.getByRole("button", { name: "Cancel" }));
  expect(store.getComposerDraft(target)?.images[0]?.file).toBe(snapshot.file);

  const text = `Look here ${formatInlineContextReference(imageContextReference(snapshot))}`;
  store.setPrompt(target, text);
  const chip = page.getByRole("button", { name: /^Image attachment, snapshot-1\.png,/ });
  await userEvent.click(chip);
  await expect.element(image).toBeVisible();
  await userEvent.click(preview.getByRole("button", { name: "Select" }));
  await userEvent.click(viewport, { position: position(160, 90) });
  const upload = await vi.waitFor(() => {
    const pending = readAttachmentUpload(snapshot.id);
    if (pending?.status !== "ready") throw new Error("Original upload is not ready");
    return pending.attachmentId;
  });
  await userEvent.click(preview.getByRole("button", { name: "Save markup" }));
  await expect.element(preview).not.toBeInTheDocument();
  const draft = store.getComposerDraft(target)!;
  const updated = draft.images[0]!;
  expect(updated.id).toBe(snapshot.id);
  expect(updated.file).not.toBe(snapshot.file);
  expect(draft.images[1]?.file).toBe(thumbnail.file);
  expect(draft.prompt).toBe(text);
  await vi.waitFor(() => {
    const replacement = readAttachmentUpload(snapshot.id);
    expect(replacement?.status).toBe("ready");
    expect(replacement?.status === "ready" && replacement.attachmentId).not.toBe(upload);
    expect(store.getComposerDraft(target)?.persistedAttachments[0]?.sizeBytes).toBe(
      updated.sizeBytes,
    );
  });
  const bitmap = await createImageBitmap(updated.file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  expect([...context.getImageData(160, 90, 1, 1).data]).not.toEqual([51, 65, 85, 255]);
});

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
    Effect.succeed({
      attachmentId: `snapshot-upload-${++nextId}`,
      relativeUrl: "/upload",
      expiresAt: 4_102_444_800_000,
    }),
  );
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/snapshot-upload", expiresAt: 0 }),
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

async function makeSnapShotImage(
  index: number,
  source: Omit<SnapShotSource, "kind" | "capturedAt">,
): Promise<ComposerImageAttachment> {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = index % 2 === 1 ? "#334155" : "#475569";
  ctx.fillRect(0, 0, 320, 180);
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(20, 20, 280, 28);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  const file = new File([blob], `snapshot-${index}.png`, { type: "image/png" });
  return {
    type: "image",
    id: `00000000-0000-4000-8000-00000000030${index}`,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: URL.createObjectURL(blob),
    file,
    source: {
      kind: "snap-shot",
      capturedAt: "2026-01-01T00:00:00.000Z",
      ...source,
    },
  };
}

/** Computes an element's visible rect intersected against every clipping ancestor and the viewport. */
function visibleBounds(element: HTMLElement) {
  let left = 0;
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    if (!clipsX && !clipsY) continue;
    const rect = ancestor.getBoundingClientRect();
    if (clipsX) {
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    if (clipsY) {
      top = Math.max(top, rect.top);
      bottom = Math.min(bottom, rect.bottom);
    }
  }
  const rect = element.getBoundingClientRect();
  const visLeft = Math.max(rect.left, left);
  const visTop = Math.max(rect.top, top);
  const visRight = Math.min(rect.right, right);
  const visBottom = Math.min(rect.bottom, bottom);
  return {
    rect,
    width: Math.max(0, visRight - visLeft),
    height: Math.max(0, visBottom - visTop),
  };
}

function expectFullyVisible(element: HTMLElement, label: string) {
  const visible = visibleBounds(element);
  expect(visible.rect.width, `${label} width`).toBeGreaterThan(0);
  expect(visible.rect.height, `${label} height`).toBeGreaterThan(0);
  expect(visible.width, `${label} unclipped width`).toBeGreaterThanOrEqual(visible.rect.width - 1);
  expect(visible.height, `${label} unclipped height`).toBeGreaterThanOrEqual(
    visible.rect.height - 1,
  );
}

it("renders each screenshot as its own unclipped soft filled panel, scrolls longer stacks, and preserves removal and sending", async () => {
  const thread = threadWithHistory("screenshot-blocks", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptUploads();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(960, 800);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const shots = await Promise.all([
    makeSnapShotImage(1, {
      appName: "Finder",
      windowTitle: "Downloads",
      accessibleText: "Finder Downloads list",
    }),
    makeSnapShotImage(2, {
      appName: "Safari",
      windowTitle: "Docs",
      accessibleText: "Safari Docs page",
    }),
    makeSnapShotImage(3, {
      appName: "Terminal",
      windowTitle: "zsh",
      accessibleText: "Terminal zsh",
    }),
    makeSnapShotImage(4, {
      appName: "Xcode",
      windowTitle: "Slub.xcodeproj",
      accessibleText: "Xcode workspace",
    }),
  ]);
  using _urls = {
    [Symbol.dispose]() {
      for (const shot of shots) URL.revokeObjectURL(shot.previewUrl);
    },
  };

  const store = useComposerDraftStore.getState();
  store.addImage(target, shots[0]!);
  store.addImage(target, shots[1]!);

  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-screenshot-block="true"]')).toHaveLength(2),
  );

  const root = document.documentElement;
  setTheme("slub");
  using _resetMode = { [Symbol.dispose]: () => setAppearanceMode("light") };
  for (const mode of ["light", "dark"] as const) {
    setAppearanceMode(mode);
    await expect.poll(() => root.classList.contains("dark")).toBe(mode === "dark");
    const blocks = Array.from(
      document.querySelectorAll<HTMLElement>('[data-screenshot-block="true"]'),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[1]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      blocks[0]!.getBoundingClientRect().bottom,
    );
    for (const [index, block] of blocks.entries()) {
      const preview = block.querySelector<HTMLElement>('[data-screenshot-preview="true"]')!;
      const details = block.querySelector<HTMLElement>('[data-screenshot-details="panel"]')!;
      const marker = block.querySelector<HTMLElement>('[data-screenshot-marker="true"]')!;
      const text = block.querySelector<HTMLElement>('[data-screenshot-text="true"]')!;
      expect(preview.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        details.getBoundingClientRect().top + 1,
      );
      expect(marker.getBoundingClientRect().right).toBeLessThanOrEqual(
        text.getBoundingClientRect().left + 1,
      );
      expectFullyVisible(preview, `${mode} stacked block ${index + 1} preview`);
      expectFullyVisible(details, `${mode} stacked block ${index + 1} details`);
      expectFullyVisible(marker, `${mode} stacked block ${index + 1} marker`);
      expectFullyVisible(text, `${mode} stacked block ${index + 1} text`);
    }
    await page.screenshot({ path: `../../slub/tmp/screenshot-blocks/composer-${mode}.png` });
  }

  // Wide window side-rail mode: first and second blocks stay unclipped beside the 1-line composer.
  setAppearanceMode("light");
  await page.viewport(1240, 900);
  await vi.waitFor(() => {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    expect(rail.hasAttribute("data-side")).toBe(false);
    expect(
      rail.querySelector('[data-screenshot-preview="true"]')!.getBoundingClientRect().width,
    ).toBeGreaterThanOrEqual(180);
  });
  await page.viewport(1600, 900);
  await vi.waitFor(() => {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    expect(rail.hasAttribute("data-side")).toBe(true);
    const blocks = Array.from(rail.querySelectorAll<HTMLElement>('[data-screenshot-block="true"]'));
    expect(blocks).toHaveLength(2);
    for (const [index, block] of blocks.entries()) {
      expectFullyVisible(
        block.querySelector<HTMLElement>('[data-screenshot-preview="true"]')!,
        `wide side-rail block ${index + 1} preview`,
      );
      expectFullyVisible(
        block.querySelector<HTMLElement>('[data-screenshot-details="panel"]')!,
        `wide side-rail block ${index + 1} details`,
      );
    }
  });
  await page.screenshot({ path: "../../slub/tmp/screenshot-blocks/composer-wide-light.png" });

  // Longer stack (4 screenshots): parent rail intentionally scrolls while keeping block 1 unclipped.
  store.addImage(target, shots[2]!);
  store.addImage(target, shots[3]!);
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-screenshot-block="true"]')).toHaveLength(4),
  );
  await vi.waitFor(() => {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    expect(rail.scrollHeight).toBeGreaterThan(rail.clientHeight);
    expect(getComputedStyle(rail).overflowY).toBe("auto");
    const firstBlock = document.querySelector<HTMLElement>('[data-screenshot-block="true"]')!;
    expectFullyVisible(
      firstBlock.querySelector<HTMLElement>('[data-screenshot-preview="true"]')!,
      "wide 4-stack first preview",
    );
    expectFullyVisible(
      firstBlock.querySelector<HTMLElement>('[data-screenshot-details="panel"]')!,
      "wide 4-stack first details",
    );
  });

  // Also check stacked above composer with 4 screenshots: scrolls cleanly, first block unclipped.
  await page.viewport(960, 800);
  await vi.waitFor(() => {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    expect(rail.hasAttribute("data-side")).toBe(false);
    expect(rail.scrollHeight).toBeGreaterThan(rail.clientHeight);
    const firstBlock = document.querySelector<HTMLElement>('[data-screenshot-block="true"]')!;
    expectFullyVisible(
      firstBlock.querySelector<HTMLElement>('[data-screenshot-preview="true"]')!,
      "stacked 4-stack first preview",
    );
    expectFullyVisible(
      firstBlock.querySelector<HTMLElement>('[data-screenshot-details="panel"]')!,
      "stacked 4-stack first details",
    );
  });

  // Remove screenshots 2, 3, and 4, then send with only screenshot 1 attached.
  for (const name of ["snapshot-4.png", "snapshot-3.png", "snapshot-2.png"]) {
    const button = page.getByRole("button", { name: `Remove ${name}` });
    await button.element().scrollIntoView({ block: "nearest" });
    await userEvent.click(button);
  }
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-screenshot-block="true"]')).toHaveLength(1),
  );

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("General feedback");
  const note = page.getByRole("button", { name: "Comment on snapshot-1.png" });
  await userEvent.click(note);
  await vi.waitFor(() =>
    expect(store.getComposerDraft(target)?.prompt).toContain("snapshot-1.png"),
  );
  await userEvent.keyboard("Look at Finder");
  await userEvent.click(note);
  await userEvent.keyboard(" now{Enter}");

  await vi.waitFor(
    () => {
      const sent = dispatchedCommands().findLast((command) => command.type === "message.dispatch");
      expect(sent?.text).toContain("General feedback\n");
      expect(sent?.text).toContain("Look at Finder now");
      expect(sent?.text.match(/snapshot-1\.png/g)).toHaveLength(1);
      expect(sent?.attachments?.map((attachment) => attachment.name)).toEqual(["snapshot-1.png"]);
    },
    { timeout: DEFAULT_TYPING_HOLD_TIMINGS.graceMs + 3_000 },
  );
});
