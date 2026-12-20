import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { readAttachmentUpload } from "../../web/src/lib/attachmentUploadQueue";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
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

const editor = () => page.getByTestId("composer-editor").element() as HTMLElement;
const surface = () => editor().closest<HTMLElement>("[data-chat-composer-surface]")!;
const lane = () => surface().closest<HTMLElement>(".chat-composer-lane")!;
const rail = () => surface().querySelector<HTMLElement>("[data-slub-composer-attachments]");

function contentWidth(element: HTMLElement) {
  const style = getComputedStyle(element);
  return (
    element.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
  );
}

it("uses the draft pane for text and allocates space for previews only when attached", async () => {
  const thread = threadWithHistory("draft-composer-layout", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = "unsent-composer-layout" as DraftId;
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    envMode: "local",
  });
  drafts.setPrompt(
    draftId,
    "Shorten the opening paragraph and keep the example below it. The first two lines can be one sentence.",
  );

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1600, 900);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  const layout = () => {
    const body = editor().closest<HTMLElement>("[data-chat-composer-body]")!;
    const footer = surface().querySelector("[data-chat-composer-footer]")!;
    expect(
      Math.abs(contentWidth(body) - contentWidth(editor())),
      "editor spans the padded body",
    ).toBeLessThan(2);
    expect(footer.contains(page.getByRole("button", { name: "Attach files" }).element())).toBe(
      true,
    );
    expect(footer.contains(page.getByRole("button", { name: "Check wording" }).element())).toBe(
      true,
    );
  };

  await vi.waitFor(() => {
    expect(surface().closest("[data-slub-draft-composer]")).not.toBeNull();
    expect(rail()).toBeNull();
    expect(Math.abs(contentWidth(lane()) - surface().clientWidth)).toBeLessThan(3);
    layout();
  });
  await page.screenshot({ path: "../../slub/tmp/draft-composer-layout/wide.png" });
  const wideWidth = surface().clientWidth;

  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#475569";
  context.fillRect(0, 0, 320, 180);
  context.fillStyle = "#e2e8f0";
  context.fillRect(20, 20, 280, 28);
  const png = await new Promise<Blob>((resolve) =>
    canvas.toBlob((blob) => resolve(blob!), "image/png"),
  );
  const file = new File([png], "example.png", { type: "image/png" });
  const previewUrl = URL.createObjectURL(file);
  using _preview = { [Symbol.dispose]: () => URL.revokeObjectURL(previewUrl) };
  using _mintUpload = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({
      attachmentId: "00000000-0000-4000-8000-000000000309",
      relativeUrl: "/upload",
      expiresAt: 4_102_444_800_000,
    }),
  );
  using _verifyUpload = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/example.png", expiresAt: 4_102_444_800_000 }),
  );
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  const imageId = "00000000-0000-4000-8000-000000000308";
  drafts.addImage(draftId, {
    type: "image",
    id: imageId,
    file,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl,
  });

  await vi.waitFor(() => {
    expect(rail()?.hasAttribute("data-side")).toBe(true);
    expect(wideWidth - surface().clientWidth).toBeGreaterThan(0);
    expect(rail()!.getBoundingClientRect().left).toBeGreaterThan(
      surface().getBoundingClientRect().right,
    );
    expect(readAttachmentUpload(imageId)?.status).toBe("ready");
    layout();
  });
  await page.screenshot({ path: "../../slub/tmp/draft-composer-layout/wide-attachment.png" });

  await page.viewport(430, 850);
  await vi.waitFor(() => {
    expect(rail()?.hasAttribute("data-side")).toBe(false);
    expect(Math.abs(contentWidth(lane()) - surface().clientWidth)).toBeLessThan(3);
    expect(rail()!.getBoundingClientRect().bottom).toBeLessThan(
      editor().getBoundingClientRect().top,
    );
    layout();
  });
  await page.screenshot({ path: "../../slub/tmp/draft-composer-layout/narrow.png" });
});
