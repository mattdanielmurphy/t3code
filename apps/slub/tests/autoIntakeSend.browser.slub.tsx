import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ORCHESTRATION_V2_WS_METHODS, ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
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
import { chooseProjectForDraft, type DraftSendTarget } from "../draftSendTarget.ts";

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
  await expect.element(page.getByRole("button", { name: "Send to Auto triage" })).toBeVisible();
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
  expect(JSON.stringify(launches[0])).toContain("Auto intake agent");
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
  expect(JSON.stringify(launches[0])).not.toContain("Auto intake agent");
});
