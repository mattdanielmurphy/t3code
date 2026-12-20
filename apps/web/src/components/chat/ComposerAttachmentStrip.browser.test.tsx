import "~/index.css";

import { EnvironmentId, type SnapShotSource } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DraftId, type ComposerImageAttachment } from "../../composerDraftStore";
import { setAppearanceMode } from "../../hooks/useTheme";
import { render } from "../../../test/render";
import { ComposerAttachmentMediaRow } from "./ComposerAttachmentStrip";

const PIXEL_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function makeSnapShot(index: number, overrides?: Partial<SnapShotSource>): ComposerImageAttachment {
  const file = new File([new Uint8Array([index, 1, 2])], `snapshot-${index}.png`, {
    type: "image/png",
  });
  return {
    type: "image",
    id: `00000000-0000-4000-8000-00000000010${index}`,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: PIXEL_PNG,
    file,
    source: {
      kind: "snap-shot",
      capturedAt: "2026-01-01T00:00:00.000Z",
      appName: `App ${index}`,
      windowTitle: `Window ${index}`,
      accessibleText: `Accessible content ${index}`,
      ...overrides,
    },
  };
}

function makeRegularImage(index: number): ComposerImageAttachment {
  const file = new File([new Uint8Array([index])], `photo-${index}.png`, { type: "image/png" });
  return {
    type: "image",
    id: `00000000-0000-4000-8000-00000000020${index}`,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: PIXEL_PNG,
    file,
  };
}

function renderMediaRow(props: {
  images: ComposerImageAttachment[];
  onExpandImage?: ReturnType<typeof vi.fn>;
  onCopySnapshot?: ReturnType<typeof vi.fn>;
  onRemoveImage?: ReturnType<typeof vi.fn>;
}) {
  return render(
    <div className="w-[520px] bg-card p-4 text-foreground">
      <ComposerAttachmentMediaRow
        images={props.images}
        expandedImages={props.images}
        preparingImages={[]}
        videos={[]}
        pendingSnapShotAnimations={[]}
        pendingSnapShotIds={[]}
        uncommittedSnapShotIds={[]}
        nonPersistedImageIds={[]}
        snapShotAnimations={false}
        supportsAttachmentUploads={false}
        maxFileAttachmentBytes={null}
        environmentId={EnvironmentId.make("env-1")}
        attachmentDraftTarget={DraftId.make("draft-1")}
        canOperateThread
        onCopySnapshot={props.onCopySnapshot ?? vi.fn(async () => undefined)}
        onExpandImage={props.onExpandImage ?? vi.fn()}
        onFileOpen={vi.fn()}
        onRemoveImage={props.onRemoveImage ?? vi.fn()}
        onRemoveFile={vi.fn()}
      />
    </div>,
    { router: false },
  );
}

describe("ComposerAttachmentMediaRow screenshot blocks", () => {
  it("renders one soft filled panel per screenshot with a scaled-down large top preview and side-column marker", async () => {
    const first = makeSnapShot(1, { appName: "Finder", windowTitle: "Downloads" });
    const second = makeSnapShot(2, { appName: "Safari", windowTitle: "Docs" });
    await using _screen = await renderMediaRow({ images: [first, second] });

    const blocks = Array.from(
      document.querySelectorAll<HTMLElement>('[data-screenshot-block="true"]'),
    );
    expect(blocks).toHaveLength(2);

    const firstRect = blocks[0]!.getBoundingClientRect();
    const secondRect = blocks[1]!.getBoundingClientRect();
    // One block per screenshot, stacked vertically rather than grouped in one shared block.
    expect(secondRect.top).toBeGreaterThanOrEqual(firstRect.bottom);

    for (const block of blocks) {
      const style = getComputedStyle(block);
      expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThanOrEqual(6);

      const preview = block.querySelector<HTMLElement>('[data-screenshot-preview="true"]')!;
      const details = block.querySelector<HTMLElement>('[data-screenshot-details="panel"]')!;
      const marker = block.querySelector<HTMLElement>('[data-screenshot-marker="true"]')!;
      const text = block.querySelector<HTMLElement>('[data-screenshot-text="true"]')!;

      const previewRect = preview.getBoundingClientRect();
      const detailsRect = details.getBoundingClientRect();
      const markerRect = marker.getBoundingClientRect();
      const textRect = text.getBoundingClientRect();

      // Large preview on top, scaled down slightly from the 220x130 wireframe.
      expect(previewRect.width).toBeGreaterThanOrEqual(150);
      expect(previewRect.width).toBeLessThan(220);
      expect(previewRect.height).toBeGreaterThanOrEqual(80);
      expect(previewRect.height).toBeLessThan(130);
      expect(previewRect.bottom).toBeLessThanOrEqual(detailsRect.top + 1);

      // Marker sits in its own side column to the left of the text column.
      expect(markerRect.right).toBeLessThanOrEqual(textRect.left + 1);
      expect(Math.abs(markerRect.top - textRect.top)).toBeLessThanOrEqual(4);
    }
  });

  it("preserves preview expansion, accessibility popover, copy snapshot, and removal", async () => {
    const onExpandImage = vi.fn();
    const onCopySnapshot = vi.fn(async () => undefined);
    const onRemoveImage = vi.fn();
    const shot = makeSnapShot(1, {
      appName: "Xcode",
      windowTitle: "Slub.xcodeproj",
      accessibleText: "Build Succeeded",
    });

    await using screen = await renderMediaRow({
      images: [shot],
      onExpandImage,
      onCopySnapshot,
      onRemoveImage,
    });

    await userEvent.click(screen.getByRole("button", { name: "Preview snapshot-1.png" }));
    expect(onExpandImage).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole("button", { name: "View accessibility data" }));
    await expect.element(page.getByText("Build Succeeded")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Copy snapshot" }));
    expect(onCopySnapshot).toHaveBeenCalledOnce();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Remove snapshot-1.png" }));
    expect(onRemoveImage).toHaveBeenCalledWith(shot.id);
  });

  it("shows a dropped macOS screenshot as a block without inventing capture metadata", async () => {
    const image = { ...makeRegularImage(1), name: "Screenshot 2026-12-20 at 12.31.43 AM.png" };
    await using _screen = await renderMediaRow({ images: [image] });
    const block = document.querySelector('[data-screenshot-block="true"]')!;
    expect(block.querySelector('[data-screenshot-preview="true"]')).toBeTruthy();
    expect(block.textContent).toContain(image.name);
    expect(block.querySelector('[data-screenshot-details="panel"]')).toBeNull();
  });

  it("keeps compact regular images in their own wrap row alongside screenshot blocks and stays soft-filled in dark mode", async () => {
    setAppearanceMode("dark");
    using _reset = { [Symbol.dispose]: () => setAppearanceMode("light") };
    const shot = makeSnapShot(1, { appName: "Terminal", windowTitle: "zsh" });
    const regular = makeRegularImage(1);

    await using _screen = await renderMediaRow({ images: [shot, regular] });
    const screenshotBlocks = document.querySelectorAll('[data-screenshot-block="true"]');
    const allExpanded = document.querySelectorAll('[data-chat-composer-expanded-image="true"]');
    expect(screenshotBlocks).toHaveLength(1);
    expect(allExpanded).toHaveLength(2);

    const block = screenshotBlocks[0] as HTMLElement;
    expect(getComputedStyle(block).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});
