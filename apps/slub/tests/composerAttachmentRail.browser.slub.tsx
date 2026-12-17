import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/index.css";
import "../../web/src/components/ChatView";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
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

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The upload queue outlives each render. Unanswered uploads in the layout cases
// would occupy all its slots before the image-only send case starts.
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

async function pngFile(name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 30;
  canvas.getContext("2d")!.fillRect(0, 0, 40, 30);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return new File([blob], name, { type: "image/png" });
}

async function pasteImages(count: number) {
  const editor = document.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
  const data = new DataTransfer();
  for (let i = 0; i < count; i++) data.items.add(await pngFile(`shot-${i}.png`));
  editor.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
}

function expectFlush() {
  const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
  const surface = document.querySelector<HTMLElement>('[data-chat-composer-surface="true"]')!;
  const r = rail.getBoundingClientRect();
  const s = surface.getBoundingClientRect();
  expect(getComputedStyle(rail).position).toBe("absolute");
  expect(Math.abs(r.top - s.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.bottom - s.bottom)).toBeLessThanOrEqual(1);
  expect(r.left).toBeGreaterThanOrEqual(s.right);
  expect(r.right).toBeLessThanOrEqual(window.innerWidth);
}

// Pasted screenshots beside the composer line up with its top and bottom edges at every editor
// height and image count, not only once the editor reaches three lines.
it.each([1, 5])("the attachment rail matches the composer box with %i image(s)", async (count) => {
  const thread = threadWithHistory(`attach-rail-${count}`, 1);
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
  await page.viewport(1600, 900);
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("one line");
  await pasteImages(count);
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[data-chat-composer-expanded-image="true"]')).toHaveLength(
      count,
    ),
  );
  await vi.waitFor(expectFlush);
  // Wide window: five screenshots get at least three columns instead of a sliver.
  if (count === 5) {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    expect(rail.getBoundingClientRect().width).toBeGreaterThanOrEqual(200);

    await page.viewport(900, 900);
    await vi.waitFor(() => {
      const editor = page.getByTestId("composer-editor").element().getBoundingClientRect();
      const previews = rail.getBoundingClientRect();
      expect(getComputedStyle(rail).position).toBe("static");
      expect(previews.width).toBeGreaterThanOrEqual(editor.width);
      expect(previews.bottom).toBeLessThanOrEqual(editor.top);
    });
    await page.viewport(1600, 900);
    await vi.waitFor(expectFlush);
  }
  // No blank strip after the last column of previews.
  {
    const rail = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]')!;
    const tiles = rail.querySelectorAll('[data-chat-composer-expanded-image="true"]');
    const lastRight = Math.max(...Array.from(tiles, (t) => t.getBoundingClientRect().right));
    expect(rail.getBoundingClientRect().right - lastRight).toBeLessThanOrEqual(12);
  }
  await page.screenshot({ path: `../../slub/tmp/rail-${count}-1line.png` });

  await userEvent.keyboard("{Shift>}{Enter}{/Shift}second line");
  await vi.waitFor(expectFlush);
  await page.screenshot({ path: `../../slub/tmp/rail-${count}-2lines.png` });

  await userEvent.keyboard(
    "{Shift>}{Enter}{/Shift}3{Shift>}{Enter}{/Shift}4{Shift>}{Enter}{/Shift}5",
  );
  await vi.waitFor(expectFlush);
  await page.screenshot({ path: `../../slub/tmp/rail-${count}-5lines.png` });

  // After sending, no empty box is left beside the next message's composer.
  await userEvent.keyboard("{Enter}");
  await new Promise((resolve) => setTimeout(resolve, 800));
  await userEvent.keyboard("next message");
  await new Promise((resolve) => setTimeout(resolve, 800));
  const leftover = document.querySelector<HTMLElement>('[data-slub-composer-attachments="true"]');
  if (leftover) expect(getComputedStyle(leftover).visibility).toBe("hidden");
  await page.screenshot({ path: `../../slub/tmp/rail-${count}-after-send.png` });
});

it("pastes into an empty draft as an image pill with the full name and size on hover", async () => {
  const thread = threadWithHistory("empty-attachment", 1);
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
  await page.viewport(1080, 720);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await pasteImages(1);
  const pill = editor.getByRole("button", { name: /Image attachment, shot-0.png, / });
  await expect.element(pill, { timeout: 6000 }).toBeVisible();
  expect(pill.element().textContent).toBe("Picture");
  expect(pill.element().getBoundingClientRect().width).toBeLessThan(110);
  await userEvent.hover(pill);
  const tooltip = page.getByText("shot-0.png 1 KB", { exact: true });
  await expect.element(tooltip, { timeout: 6000 }).toBeVisible();
  await page.screenshot({ path: "../../slub/tmp/image-pill.png" });
  expect(getComputedStyle(pill.element()).borderRadius).toBe("999px");
  await userEvent.keyboard("Check this{Enter}");
  await vi.waitFor(
    () => {
      const message = dispatchedCommands().findLast(
        (command) => command.type === "message.dispatch",
      );
      expect(message?.text).toContain("shot-0.png");
      expect(message?.text).toContain("Check this");
      expect(message?.attachments).toHaveLength(1);
    },
    { timeout: 8000 },
  );
});
