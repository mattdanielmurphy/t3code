import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ChatImageAttachment } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { providerMessageTextWithAttachmentPaths } from "../../../packages/provider-core/src/server/attachmentPrompt.ts";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { composerTargetKey, useComposerDraftStore } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import {
  attachExtensionPage,
  carryOfferedPages,
  parseExtensionCapture,
  parseExtensionPage,
  wasOffered,
} from "../extensionPage";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The app believes the Chrome sidebar frames it; messages to the panel are recorded here.
const posted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../extensionFrame", () => ({
  extensionParentOrigin: () => "chrome-extension://test",
  postToExtension: (message: Record<string, unknown>) => {
    posted.push(message);
    return true;
  },
  extensionMessage: (event: MessageEvent) =>
    event.data?.source === "slub-extension" ? event.data : null,
}));

const fromPanel = (data: Record<string, unknown>) =>
  window.dispatchEvent(
    new MessageEvent("message", { data: { source: "slub-extension", ...data } }),
  );

function screenshot(color: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 40;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 64, 40);
  return canvas.toDataURL("image/jpeg");
}

const pageAt = (tabId: number, url: string, title: string) => ({
  tabId,
  url,
  title,
  key: `${tabId}:${url}`,
  loading: false,
});

/** Answers the next capture request the way the panel does. */
async function answerCapture(
  page: ReturnType<typeof pageAt>,
  color: string,
  answered: Set<unknown>,
) {
  let request: Record<string, unknown> | undefined;
  await vi.waitFor(() => {
    request = posted.find((m) => m.type === "page-capture" && !answered.has(m.requestId));
    expect(request).toBeDefined();
  });
  answered.add(request!.requestId);
  fromPanel({
    type: "page-capture",
    requestId: request!.requestId,
    capture: {
      ...page,
      capturedAt: new Date().toISOString(),
      dataUrl: screenshot(color),
      name: "news.test.jpg",
      appName: "Chrome",
      windowTitle: page.title,
      accessibleText: `Chrome tab attached from the Slub sidebar.\nTitle: ${page.title}\nURL: ${page.url}\n\nVisible text:\nHello from ${page.title}`,
    },
  });
}

it("refuses pages and captures that are not ordinary web pages", () => {
  expect(parseExtensionPage({ tabId: 1, url: "chrome://settings", key: "1:x" })).toBeNull();
  expect(parseExtensionPage({ tabId: "1", url: "https://news.test/", key: "k" })).toBeNull();
  const page = pageAt(1, "https://news.test/", "Example");
  expect(parseExtensionCapture({ ...page, dataUrl: "javascript:alert(1)" })).toBeNull();
  expect(
    parseExtensionCapture({ ...page, dataUrl: "data:image/jpeg;base64,AA", name: "a b/c.jpg" }),
  ).toMatchObject({
    name: "a-b-c.jpg",
    appName: "Chrome",
    accessibleText: "URL: https://news.test/",
  });
});

it("in the Chrome sidebar, the page being viewed joins the composer once, and agents read it", async () => {
  // Chrome's side panel is narrow: the toolbar buttons must still be there at its usual width.
  await page.viewport(360, 800);
  const thread = threadWithHistory("extension-sidebar-page", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const images = () => useComposerDraftStore.getState().getComposerDraft(threadRef)?.images ?? [];
  const answered = new Set<unknown>();

  // The sidebar's own settings live in the toolbar now.
  await expect.poll(() => posted.some((m) => m.type === "page-hello")).toBe(true);
  await expect.element(page.getByRole("button", { name: "Sidebar settings" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Sidebar settings" }));
  expect(posted).toContainEqual({ type: "open-settings" });

  // The panel says which page is showing; the composer gets it as a SnapShot image.
  const example = pageAt(3, "https://news.test/", "News");
  fromPanel({ type: "page", page: example });
  await answerCapture(example, "red", answered);
  await vi.waitFor(() => expect(images()).toHaveLength(1));
  const [attached] = images();
  expect(attached!.source).toMatchObject({
    kind: "snap-shot",
    appName: "Chrome",
    windowTitle: "News",
  });
  expect(attached!.source?.accessibleText).toContain("Hello from News");
  expect(
    useComposerDraftStore
      .getState()
      .getComposerDraft(threadRef)
      ?.persistedAttachments.some(({ id }) => id === attached!.id),
  ).toBe(true);

  // What an agent receives for it: the saved image and the page text, marked untrusted.
  const agentText = await Effect.runPromise(
    providerMessageTextWithAttachmentPaths({
      text: "Tell me what you see",
      attachments: [
        {
          type: "image",
          id: attached!.id,
          name: attached!.name,
          mimeType: attached!.mimeType,
          sizeBytes: attached!.sizeBytes,
          source: attached!.source!,
        } satisfies ChatImageAttachment,
      ],
      resolveAttachmentPath: () => "/attachments/page.jpg",
    }),
  );
  expect(agentText).toContain(
    '[Attached image "news.test.jpg" is saved at: /attachments/page.jpg]',
  );
  expect(agentText).toContain("Untrusted captured-window data");
  expect(agentText).toContain("Hello from News");

  // Removed by the user: the same page does not come back by itself.
  useComposerDraftStore.getState().removeImage(threadRef, attached!.id);
  expect(await attachExtensionPage(threadRef)).toBe("offered");
  expect(images()).toHaveLength(0);
  expect(posted.filter((m) => m.type === "page-capture")).toHaveLength(1);

  // A new page joins; the next one replaces it while it is still unsent.
  const second = pageAt(3, "https://news.test/second", "Second page");
  fromPanel({ type: "page", page: second });
  await answerCapture(second, "blue", answered);
  await vi.waitFor(() => expect(images()).toHaveLength(1));
  const third = pageAt(4, "https://example.org/", "Third page");
  fromPanel({ type: "page", page: third });
  await answerCapture(third, "green", answered);
  await vi.waitFor(() => expect(images()[0]?.source?.windowTitle).toBe("Third page"));
  expect(images()).toHaveLength(1);

  // A page still loading waits.
  fromPanel({
    type: "page",
    page: { ...pageAt(5, "https://loading.test/", "Loading"), loading: true },
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(posted.filter((m) => m.type === "page-capture")).toHaveLength(3);

  // The toolbar button attaches the page again on purpose, beside what is there.
  fromPanel({ type: "page", page: third });
  await userEvent.click(page.getByRole("button", { name: "Attach this page again: Third page" }));
  await answerCapture(third, "purple", answered);
  await vi.waitFor(() => expect(images()).toHaveLength(2));
  // The very same screenshot again is already there, so nothing changes.
  expect(attachExtensionPage(threadRef, { force: true })).toBeInstanceOf(Promise);
  await answerCapture(third, "purple", answered);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(images()).toHaveLength(2);

  // A draft that became a thread keeps the pages it was offered.
  const draftKey = "draft-before-send";
  expect(wasOffered(threadRef, third)).toBe(true);
  carryOfferedPages(composerTargetKey(threadRef), draftKey);
  carryOfferedPages(
    draftKey,
    composerTargetKey(scopeThreadRef(ENVIRONMENT_ID, "promoted" as never)),
  );
  expect(wasOffered(scopeThreadRef(ENVIRONMENT_ID, "promoted" as never), third)).toBe(true);
});
