import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  collectComposerContextReferences,
  projectComposerContextForProvider,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { autoIntakeContext, forAutoIntakeProvider } from "../autoIntake";
import { chooseProjectForDraft, type DraftSendTarget } from "../draftSendTarget.ts";
import type { TaskDraft, TaskDraftSave } from "../taskDraftContract.ts";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const SCRATCH = {
  id: ProjectId.make("auto-scratch"),
  title: "No project",
  isScratch: true as const,
};
const MUSIC = ProjectId.make("project-music");

async function sendFromProjectlessDraft(
  name: string,
  workspaceExplicit: boolean,
  target?: DraftSendTarget,
) {
  const thread = threadWithHistory(`project-guess-send-${name}`, 1);
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [SCRATCH, { id: MUSIC, title: "Music Connect" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = `draft-project-guess-send-${name}` as DraftId;
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH.id), draftId, {
      envMode: "local",
      ...(workspaceExplicit ? { workspaceExplicit: true } : {}),
    });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  // Projects arrive with the shell; the draft is opened once they have.
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  const launches: unknown[] = [];
  const launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
    launches.push(input);
    return Effect.never;
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("In Music Connect, fix the levels. Then add live dictation to Code.");
  await expect.element(page.getByRole("button", { name: "Send with Auto" })).toBeVisible();
  if (target) chooseProjectForDraft(draftId, target);
  await userEvent.keyboard("{Enter}");
  // A project-file read the fake never answers holds the send until its 5 s timeout.
  await vi.waitFor(() => expect(launches).toHaveLength(1), { timeout: 8_000 });
  return { launches, app, disposables: [environment, launch] as const };
}

// 2026-12-06: a ⌘N draft whose Send read "Send to mattinee" was created in No project. The draft
// moved, but the send ran with the composer's previous render (the old project) because nothing
// waited for the moved draft to render. A draft with an explicit workspace has no pending project
// default to wait on, so it sent at once and lost every time.
it("a projectless draft is created in the project chosen for it, even when the send is instant", async () => {
  const { launches, app, disposables } = await sendFromProjectlessDraft("instant", true, {
    kind: "project",
    project: { environmentId: ENVIRONMENT_ID, projectId: MUSIC },
  });
  using _environment = disposables[0];
  using _launch = disposables[1];
  await using _app = app;
  expect(launches[0]).toMatchObject({ projectId: MUSIC });
});

it("a projectless draft waiting on its project's workspace default is created in that project", async () => {
  const { launches, app, disposables } = await sendFromProjectlessDraft("default", false, {
    kind: "project",
    project: { environmentId: ENVIRONMENT_ID, projectId: MUSIC },
  });
  using _environment = disposables[0];
  using _launch = disposables[1];
  await using _app = app;
  expect(launches[0]).toMatchObject({ projectId: MUSIC });
});

it("sends the complete mixed request to Auto in the scratch project", async () => {
  const { launches, app, disposables } = await sendFromProjectlessDraft("auto", true);
  using _environment = disposables[0];
  using _launch = disposables[1];
  await using _app = app;
  expect(launches[0]).toMatchObject({ projectId: SCRATCH.id });
  expect(JSON.stringify(launches[0])).not.toContain("Auto intake agent");
  expect(launches[0]).toMatchObject({ initialMessage: { context: { slubAutoIntake: true } } });
  expect(JSON.stringify(launches[0])).toContain("Then add live dictation to Code.");
});

it("keeps a deliberate No project send direct", async () => {
  const { launches, app, disposables } = await sendFromProjectlessDraft("plain", true, {
    kind: "none",
  });
  using _environment = disposables[0];
  using _launch = disposables[1];
  await using _app = app;
  expect(launches[0]).toMatchObject({ projectId: SCRATCH.id });
  expect(JSON.stringify(launches[0])).not.toContain("slubAutoIntake");
});

it("restores two synced screenshot chips and sends their original bytes to Auto", async () => {
  const thread = threadWithHistory("auto-synced-screenshots", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [SCRATCH],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });

  // Store actual upload bodies by server id, then serve those same bytes to the restored draft.
  const uploads = new Map<string, Blob>();
  const uploadUrls = new WeakMap<XMLHttpRequest, string>();
  let nextUpload = 0;
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () => {
    const attachmentId = `pending-screenshot-${++nextUpload}`;
    return Effect.succeed({
      attachmentId,
      relativeUrl: `/draft-test-assets/${attachmentId}`,
      expiresAt: 4_102_444_800_000,
    });
  });
  using _asset = answerRpc(
    WS_METHODS.assetsCreateUrl,
    ({ resource }: { resource: { attachmentId: string } }) =>
      Effect.succeed({
        relativeUrl: `/draft-test-assets/${resource.attachmentId}`,
        expiresAt: 4_102_444_800_000,
      }),
  );
  const originalOpen = XMLHttpRequest.prototype.open;
  using _open = vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
  ) {
    uploadUrls.set(this, new URL(url, location.href).pathname.split("/").at(-1)!);
    originalOpen.call(this, method, url, true);
  });
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  using _upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
    body,
  ) {
    if (!(body instanceof Blob)) throw new Error("Expected attachment upload bytes");
    uploads.set(uploadUrls.get(this)!, body);
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  const fakeFetch = globalThis.fetch;
  using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith("/draft-test-assets/")) return fakeFetch(input, init);
    const blob = uploads.get(url.pathname.split("/").at(-1)!);
    return Promise.resolve(blob ? new Response(blob) : new Response(null, { status: 404 }));
  });

  const draftId = "draft-auto-synced-screenshots" as DraftId;
  const restoredId = "draft-auto-restored-screenshots" as DraftId;
  const saves: TaskDraftSave[] = [];
  using _save = answerRpc("server.slubTaskDraftSave", (input: TaskDraftSave) => {
    const copy = input.id === draftId && input.content.text.endsWith("with the same filename.");
    if (copy) saves.push(input);
    return Effect.succeed({
      id: copy ? restoredId : input.id,
      revision: input.baseRevision + 1,
      content: input.content,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      device: "Mac",
      copiedFrom: copy ? draftId : null,
      deletedAt: null,
      deletion: null,
      clearedByThreadId: null,
      clearedByTitle: null,
      note: null,
    } satisfies TaskDraft);
  });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH.id), draftId, {
      envMode: "local",
      workspaceExplicit: true,
    });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("First screenshot ");
  const screenshots: Blob[] = [];
  for (const [index, color] of ["red", "blue"].entries()) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 20;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 20, 20);
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
    screenshots.push(png);
    const data = new DataTransfer();
    data.items.add(new File([png], "image.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    await expect.poll(() => editor.element().querySelectorAll("img").length).toBe(index + 1);
    if (index === 0) await userEvent.keyboard(" then second screenshot ");
  }
  await userEvent.keyboard(" with the same filename.");
  const originalText = useComposerDraftStore.getState().getComposerDraft(draftId)!.prompt;
  expect(replaceComposerContextReferences(originalText, () => "[image]")).toMatch(
    /First screenshot\s*\[image\]\s+then second screenshot\s*\[image\]\s+with the same filename\.$/,
  );
  await vi.waitFor(() => expect(saves).toHaveLength(1), { timeout: 5_000 });
  expect(replaceComposerContextReferences(saves[0]!.content.text, ({ label }) => label)).toBe(
    replaceComposerContextReferences(originalText, ({ label }) => label),
  );
  await vi.waitFor(() =>
    expect(useComposerDraftStore.getState().getComposerDraft(restoredId)?.images).toHaveLength(2),
  );
  await router.navigate({ to: "/draft/$draftId", params: { draftId: restoredId } });
  const send = page.getByRole("button", { name: "Send with Auto" });
  await expect.element(send).toBeVisible();
  await expect.poll(() => editor.element().querySelectorAll("img").length).toBe(2);
  await userEvent.click(send);
  await vi.waitFor(() => expect(launches).toHaveLength(1), { timeout: 8_000 });

  expect(launches[0]).toMatchObject({ projectId: SCRATCH.id, threadId: restoredId });
  const { text, attachments, context } = launches[0]!.initialMessage!;
  expect(text).not.toContain("Auto intake agent");
  expect(context).toMatchObject({ slubAutoIntake: true });
  const refs = collectComposerContextReferences(text);
  expect(refs).toHaveLength(2);
  const projected = projectComposerContextForProvider({ text, records: context?.records ?? [] });
  expect(projected).toContain("First screenshot [Image: image.png;");
  expect(projected).toContain("then second screenshot [Image: image.png;");
  expect(projected).toContain("with the same filename.");
  expect(projected).not.toContain('unavailable="true"');
  expect(attachments).toHaveLength(2);
  expect(uploads.size).toBe(2);
  for (const [index, ref] of refs.entries()) {
    const attachment = attachments[index]!;
    expect(context?.records.find((record) => record.contextId === ref.contextId)).toMatchObject({
      kind: "image",
      attachmentId: attachment.id,
    });
    expect(await uploads.get(attachment.id)?.arrayBuffer()).toEqual(
      await screenshots[index]!.arrayBuffer(),
    );
  }
}, 45_000);

it("shows the original question in a legacy Auto bubble, with no hidden instructions to expand", async () => {
  const text = "Where is the new version of conversation mode?";
  const legacy = forAutoIntakeProvider({ text, context: autoIntakeContext(text) }).text.replace(
    /Keep routing instructions,[\s\S]*?(?=## User request)/u,
    "",
  );
  const fixture = threadWithHistory("auto-history", 1);
  const thread = {
    ...fixture,
    items: fixture.items.map((item) =>
      item.type === "user_message" ? { ...item, text: legacy } : item,
    ),
  };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [SCRATCH, { id: MUSIC, title: "Music Connect" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(text, { exact: true })).toBeVisible();
  expect(document.body.textContent).not.toContain("Auto intake agent");
  expect(document.body.textContent).not.toContain("User request");
  expect(document.body.textContent).not.toContain("Show more");
});
