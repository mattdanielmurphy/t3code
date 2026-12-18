import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import appCss from "../../web/src/index.css?inline";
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

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

async function openComposer(name: string) {
  const thread = threadWithHistory(`project-tags-${name}`, 1);
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [
      { id: ProjectId.make("project-music"), title: "Music Connect" },
      { id: ProjectId.make("project-notes"), title: "Notes" },
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  return { editor, app, environment, thread };
}

const chips = (editor: { element: () => Element }) =>
  editor.element().querySelectorAll("[data-project-tag-chip]");

it("opens the project menu only for # plus a letter, and Escape closes it", async () => {
  const { editor, app, environment } = await openComposer("menu");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 # Heading");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  await userEvent.keyboard(" #mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  expect(chips(editor)).toHaveLength(0);
});

it.each(["Enter", "Tab"])(
  "%s accepts a destination and Shift+Enter continues the block",
  async (key) => {
    const { editor, app, environment } = await openComposer(`chip-${key}`);
    using _environment = environment;
    await using _app = app;
    await userEvent.keyboard("#mc");
    await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
    await userEvent.keyboard(`{${key}}fix audio{Shift>}{Enter}{/Shift}and levels`);
    await expect.poll(() => chips(editor).length).toBe(1);
    expect(editor.element().querySelectorAll("[data-project-tag-block]")).toHaveLength(2);
    await userEvent.keyboard("{Shift>}{Enter}{Enter}{/Shift}for me");
    expect(editor.element().textContent).toContain("For me");
    expect(editor.element().querySelectorAll("[data-project-tag-block]")).toHaveLength(2);
  },
);

it("changes an existing destination for its entire tagged block", async () => {
  const { editor, app, environment } = await openComposer("retarget");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Tab}fix audio{Shift>}{Enter}{/Shift}and levels");
  await userEvent.click(editor.getByRole("button", { name: "Change destination: Music Connect" }));
  await userEvent.click(page.getByText("Notes", { exact: true }).last());
  await expect
    .element(editor.getByRole("button", { name: "Change destination: Notes" }))
    .toBeVisible();
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]).toMatchObject({
    projectId: "project-notes",
    initialMessage: { text: "Fix audio\nAnd levels" },
  });
});

it("sends the tagged part to a new thread in its project and marks it in the current thread", async () => {
  const { editor, app, environment } = await openComposer("send");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("hello there{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Enter}fix audio{Shift>}{Enter}{Enter}{/Shift}bye");
  await expect.poll(() => chips(editor).length).toBe(1);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(JSON.stringify(dispatchedCommands())).toContain("[Sent to Music Connect, not for you]");
  expect(launches[0]).toMatchObject({
    projectId: "project-music",
    initialMessage: {
      text: "Fix audio\n\n[Context from the rest of the message]\nHello there\nBye",
    },
  });
});

it("routes Shift+Enter lines and their pasted screenshot together", async () => {
  const { editor, app, environment } = await openComposer("screenshot");
  using _environment = environment;
  await using _app = app;
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({
      attachmentId: "pending-screenshot",
      relativeUrl: "/upload",
      expiresAt: 4_102_444_800_000,
    }),
  );
  using _verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/pending-screenshot", expiresAt: 0 }),
  );
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const uploads: Blob[] = [];
  using _upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
    body,
  ) {
    if (!(body instanceof Blob)) throw new Error("Expected attachment upload bytes");
    uploads.push(body);
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  const launches: Array<{
    initialMessage: {
      text: string;
      attachments: Array<{ id: string; name: string; type: string }>;
      context?: OrchestrationMessageContext;
    };
  }> = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Tab}fix audio{Shift>}{Enter}{/Shift}see ");
  const canvas = document.createElement("canvas");
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const data = new DataTransfer();
  data.items.add(new File([png], "screenshot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await expect
    .element(editor.getByRole("button", { name: /Image attachment, screenshot\.png, / }))
    .toBeVisible();
  await userEvent.keyboard("for context");
  expect(chips(editor)).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  const { text, attachments, context } = launches[0]!.initialMessage;
  expect(attachments).toHaveLength(1);
  expect(attachments[0]?.name).toBe("screenshot.png");
  expect(attachments[0]?.type).toBe("image");
  expect(attachments[0]?.id).toBe("pending-screenshot");
  expect(uploads).toHaveLength(1);
  expect(await uploads[0]!.arrayBuffer()).toEqual(await png.arrayBuffer());
  expect(context?.records).toMatchObject([{ kind: "image", attachmentId: attachments[0]?.id }]);
  const projected = projectComposerContextForProvider({ text, records: context?.records ?? [] });
  expect(projected).toContain("Fix audio\nSee [Image: screenshot.png; ref=");
  expect(projected).toMatch(/\] for context$/m);
  expect(projected).not.toContain('unavailable="true"');
});

it("sends an untagged message exactly as before", async () => {
  const { app, environment } = await openComposer("plain");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 plain{Enter}");
  // Untagged messages take the normal idle-thread path, including the typing grace period.
  await vi.waitFor(
    () => {
      const sent = dispatchedCommands().filter((command) => command.type === "message.dispatch");
      expect(sent.map((command) => command.text)).toEqual(["#123 plain"]);
    },
    { timeout: DEFAULT_TYPING_HOLD_TIMINGS.graceMs + 2_000 },
  );
  const dispatched = JSON.stringify(dispatchedCommands());
  expect(dispatched).not.toContain("Sent to");
  expect(dispatched).not.toContain("project-music");
});

it("opens a shared editor on typed selection and saves a pasted screenshot with the comment", async () => {
  const { editor, app, environment, thread } = await openComposer("citation");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("Keep this draft. ");
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await userEvent.tripleClick(answer);
  await expect.element(page.getByRole("button", { name: "Comment on selection" })).toBeVisible();
  await userEvent.keyboard("F");
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(comment).toHaveFocus();
  await expect.poll(() => comment.element().getBoundingClientRect().width).toBeGreaterThan(300);
  await expect.element(editor).not.toBeVisible();
  await userEvent.keyboard("ix this");
  await expect.element(comment).toHaveTextContent("Fix this");
  const canvas = document.createElement("canvas");
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const data = new DataTransfer();
  data.items.add(new File([png], "comment.png", { type: "image/png" }));
  comment
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await expect.element(page.getByRole("img", { name: "comment.png" })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("Keep this draft.");
  await expect
    .element(editor.getByRole("button", { name: /Image attachment, comment\.png/ }))
    .toBeVisible();
  await userEvent.click(editor.getByRole("button", { name: "Edit citation comment" }));
  await expect.element(comment).toHaveTextContent("Fix this");
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(comment).not.toBeInTheDocument();
});

it("keeps composer controls visible and grows the editor as text adds lines", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await page.viewport(1280, 900);
  const { editor, app, environment, thread } = await openComposer("height");
  using _environment = environment;
  await using _app = app;
  const surface = editor.element().closest("[data-chat-composer-main-surface]")!;
  const footer = surface.querySelector<HTMLElement>("[data-chat-composer-footer]")!;
  const editorHeight = () => editor.element().getBoundingClientRect().height;
  const composerHeight = () => surface.getBoundingClientRect().height;
  const footerHeight = () => footer.getBoundingClientRect().height;
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await userEvent.click(answer);
  await expect.poll(footerHeight).toBeGreaterThan(0);
  const emptyEditorHeight = editorHeight();
  const emptyComposerHeight = composerHeight();
  await userEvent.hover(editor);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.click(editor);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.keyboard("First line");
  expect(editorHeight()).toBe(emptyEditorHeight);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}Second line");
  await expect.poll(editorHeight).toBeGreaterThan(emptyEditorHeight);
  await expect.poll(composerHeight).toBeGreaterThan(emptyComposerHeight);
  const twoLineHeight = editorHeight();
  await userEvent.click(answer);
  expect(editorHeight()).toBe(twoLineHeight);
  expect(footerHeight()).toBeGreaterThan(0);
});
