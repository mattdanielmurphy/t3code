import "~/index.css";

import { expect, it, vi } from "vite-plus/test";

import type { ComposerImageAttachment } from "../../composerDraftStore";
import { render } from "../../../test/render";
import { ComposerRestingImagePreviews } from "./ComposerAttachmentStrip";

function makeImage(index: number): ComposerImageAttachment {
  const file = new File([new Uint8Array([index])], `shot-${index}.png`, { type: "image/png" });
  return {
    type: "image",
    id: `00000000-0000-4000-8000-00000000000${index}`,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: "",
    file,
  };
}

it("keeps every image in one horizontally scrolling row that leaves the prompt most of the width", async () => {
  const images = Array.from({ length: 9 }, (_, index) => makeImage(index + 1));
  await using _screen = await render(
    <div style={{ display: "flex", width: 480 }}>
      <div style={{ flex: "1 1 0", minWidth: 0 }}>prompt</div>
      <ComposerRestingImagePreviews
        images={images}
        allImages={images}
        resolvedTheme="light"
        onExpandImage={vi.fn()}
        onCopySnapshot={vi.fn()}
      />
    </div>,
  );

  const row = document.querySelector<HTMLElement>('[data-chat-composer-resting-images="true"]');
  expect(row).not.toBeNull();
  expect(row!.querySelectorAll("button")).toHaveLength(9);
  expect(row!.getBoundingClientRect().width).toBeLessThanOrEqual(480 * 0.4 + 1);
  expect(row!.scrollWidth).toBeGreaterThan(row!.clientWidth);
  expect(getComputedStyle(row!).overflowX).toBe("auto");
  const tops = new Set(
    Array.from(row!.querySelectorAll("button"), (button) => button.getBoundingClientRect().top),
  );
  expect(tops.size).toBe(1);
});
