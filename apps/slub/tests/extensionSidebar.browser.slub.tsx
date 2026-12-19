import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2Command,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import {
  ComposerSpeechButton,
  ComposerSpeechRecordingPill,
} from "../../web/src/components/chat/ComposerSpeechButton";
import { type DraftId, useComposerDraftStore } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getThemeSnapshot, setAppearanceMode } from "../../web/src/hooks/useTheme";
import stylesheet from "../../web/src/index.css?inline";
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
import { forAutoIntakeProvider } from "../autoIntake";
import { withExtensionTabForProvider } from "../extensionTabContext";
import { VoiceInputSession, type VoiceInputTarget } from "../overrides/voiceInputSession";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The fixture has a scratch project but its config omits the scratch workspace root.
vi.mock("../../web/src/hooks/useScratchProject", async (original) => {
  const actual = await original<typeof import("../../web/src/hooks/useScratchProject")>();
  return {
    ...actual,
    useScratchProject: () => ({
      ...actual.useScratchProject(),
      scratchEnvironmentId: () => ENVIRONMENT_ID,
      scratchWorkspaceRootFor: () => "/workspace/No project",
    }),
  };
});

const frame = vi.hoisted(() => ({
  framed: true,
  posted: [] as Array<Record<string, unknown>>,
}));
vi.mock("../extensionFrame", () => ({
  extensionParentOrigin: () => (frame.framed ? "chrome-extension://test" : null),
  postToExtension: (message: Record<string, unknown>) => {
    if (!frame.framed) return false;
    frame.posted.push(message);
    return true;
  },
  extensionMessage: (event: MessageEvent) =>
    frame.framed && event.data?.source === "slub-extension" ? event.data : null,
}));

const fromPanel = (data: Record<string, unknown>) =>
  window.dispatchEvent(
    new MessageEvent("message", { data: { source: "slub-extension", ...data } }),
  );

const tools = {
  connected: true,
  host: "test-mac",
  cli: "/Users/test/projects/slub-extension/native/slub-browser",
};

function showTab(title: string, url: string) {
  fromPanel({
    type: "page",
    page: { tabId: 9, title, url, key: `9:${url}`, loading: false },
    tools,
    mic: "prompt",
  });
}

const scratch = { id: ProjectId.make("auto-scratch"), title: "No project", isScratch: true };

async function openThread(
  name: string,
  additionalThreads: ReturnType<typeof threadWithHistory>[] = [],
) {
  frame.posted.length = 0;
  const thread = threadWithHistory(name, 1);
  const environment = installFakeEnvironment([thread, ...additionalThreads], {
    acceptCommands: true,
    extraProjects: [scratch],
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
  return { app, environment, thread, router };
}

async function typeMessage(message: string) {
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard(message);
}

type Dispatch = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;
const messages = () =>
  dispatchedCommands().filter(
    (command): command is Dispatch => command.type === "message.dispatch",
  );
const sample = [
  "Tell me what you see",
  "",
  "Sent from the Slub sidebar in Chrome. You have live access to the user's current Chrome tab: commands act on whatever tab is active when you run them, so re-read after the user scrolls or switches tabs. On test-mac: `~/projects/slub-extension/native/slub-browser current`, `~/projects/slub-extension/native/slub-browser read`, `~/projects/slub-extension/native/slub-browser scroll down|up|top|bottom|'<selector>'`, `~/projects/slub-extension/native/slub-browser click '<selector>'`, `~/projects/slub-extension/native/slub-browser eval '<JavaScript>'` (DOM; --main for page variables); `~/projects/slub-extension/native/slub-browser --help` for more. At send time: Today's News — https://news.test/latest (may have changed).",
].join("\n");

it("switches tabs through recent threads and starts a draft from the sidebar shortcut", async () => {
  frame.framed = true;
  await page.viewport(360, 640);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const recent = threadWithHistory("recent-sidebar-thread", 2);
  const extras = Array.from({ length: 14 }, (_, i) => threadWithHistory(`older-sidebar-${i}`, 1));
  const { app, environment, router } = await openThread("original-sidebar-thread", [
    recent,
    ...extras,
  ]);
  using _environment = environment;
  await using _app = app;
  using _scratch = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.succeed({ projectId: scratch.id }),
  );
  // Sidebar threads start without a project, whatever project the open thread is in.
  const draftProject = () => {
    const draftId = router.state.location.pathname.match(/^\/draft\/(.+)$/)?.[1];
    return draftId
      ? useComposerDraftStore.getState().getDraftSession(draftId as DraftId)?.projectId
      : undefined;
  };
  fromPanel({ type: "tab-switched" });
  const picker = page.getByRole("dialog", { name: "Choose a thread" });
  await expect.element(picker).toBeVisible();
  await expect.element(picker.getByRole("heading", { name: "Recent threads" })).toBeVisible();
  await expect.element(picker.getByRole("heading", { name: "Older threads" })).toBeInTheDocument();
  const list = picker.getByRole("region", { name: "Recent threads" }).element();
  await expect.poll(() => list.scrollHeight > list.clientHeight).toBe(true);
  expect(picker.element().getBoundingClientRect().width).toBeLessThan(360);
  if (import.meta.env.VITE_EXTENSION_PICKER_SHOTS) {
    const path = import.meta.env.VITE_EXTENSION_PICKER_SHOTS;
    await page.screenshot({ path: `${path}/extension-thread-picker-light.png` });
    const { appearanceMode } = getThemeSnapshot();
    try {
      setAppearanceMode("dark");
      await page.screenshot({ path: `${path}/extension-thread-picker-dark.png` });
    } finally {
      setAppearanceMode(appearanceMode);
    }
  }
  await userEvent.click(picker.getByRole("link", { name: recent.title }));
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${recent.id}`);
  fromPanel({ type: "tab-switched" });
  await userEvent.click(picker.getByRole("button", { name: "New thread" }));
  await expect.poll(draftProject).toBe(scratch.id);
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: recent.id },
  });
  fromPanel({ type: "new-thread" });
  await expect.poll(draftProject).toBe(scratch.id);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
});

it("sends the current tab as provider context without capturing or attaching the page", async () => {
  frame.framed = true;
  await page.viewport(360, 800);
  const { app, environment, thread } = await openThread("extension-sidebar-live-tab");
  using _environment = environment;
  await using _app = app;
  await expect.poll(() => frame.posted.some(({ type }) => type === "page-hello")).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "Sidebar settings" }));
  expect(frame.posted).toContainEqual({ type: "open-settings" });
  showTab("Yesterday's News", "https://news.test/older");

  await typeMessage("Tell me what you see");
  showTab("Today's News", "https://news.test/latest");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 8_000 });
  const sent = messages()[0]!;
  expect(sent.text).toBe("Tell me what you see");
  expect(sent.attachments).toEqual([]);
  expect(withExtensionTabForProvider(sent.context, sent.text)).toBe(sample);
  const draft = useComposerDraftStore
    .getState()
    .getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  expect(draft?.images ?? []).toEqual([]);
  expect(frame.posted.some(({ type }) => type === "page-capture")).toBe(false);
  await expect
    .element(page.getByRole("button", { name: /Attach this page again/ }))
    .not.toBeInTheDocument();
});

it("omits the page and live tool note from a composer send after removing page context", async () => {
  frame.framed = true;
  const { app, environment } = await openThread("extension-sidebar-page-excluded");
  using _environment = environment;
  await using _app = app;
  showTab("Private page", "https://news.test/private");
  await typeMessage("Leave the page out");
  fromPanel({ type: "page", page: null, pageExcluded: true, tools: null, mic: "prompt" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 8_000 });
  const sent = messages()[0]!;
  expect(withExtensionTabForProvider(sent.context, sent.text)).toBe("Leave the page out");
});

it("carries a tab opened from a link beside the current tab", async () => {
  frame.framed = true;
  const { app, environment } = await openThread("extension-sidebar-linked-tab");
  using _environment = environment;
  await using _app = app;
  const linkedPages = [{ tabId: 12, title: "Licence", url: "https://news.test/licence" }];
  fromPanel({
    type: "page",
    page: { tabId: 9, title: "Repo", url: "https://news.test/repo", key: "9:x", loading: false },
    linkedPages,
    tools,
    mic: "prompt",
  });
  await typeMessage("Compare them");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 8_000 });
  const both = withExtensionTabForProvider(messages()[0]!.context, messages()[0]!.text);
  expect(both).toContain(
    "At send time: Repo — https://news.test/repo (may have changed). Also attached to this thread, opened from links in its tab: Licence — https://news.test/licence (tab 12). Pass --tab ID to read, scroll or click to use one of those.",
  );
});

it("still carries the linked tab after the current page is removed", async () => {
  frame.framed = true;
  const { app, environment } = await openThread("extension-sidebar-linked-only");
  using _environment = environment;
  await using _app = app;
  const linkedPages = [{ tabId: 12, title: "Licence", url: "https://news.test/licence" }];
  fromPanel({ type: "page", page: null, pageExcluded: true, linkedPages, tools, mic: "prompt" });
  await typeMessage("Only the licence");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 8_000 });
  const linkedOnly = withExtensionTabForProvider(messages()[0]!.context, messages()[0]!.text);
  expect(linkedOnly).toContain("Licence — https://news.test/licence (tab 12)");
  expect(linkedOnly).not.toContain("news.test/repo");
});

it("leaves the same composer send alone outside the extension frame", async () => {
  frame.framed = false;
  const { app, environment } = await openThread("standalone-send");
  using _environment = environment;
  await using _app = app;
  showTab("Ignored page", "https://news.test/ignored");
  await typeMessage("Plain message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 8_000 });
  const sent = messages()[0]!;
  expect(withExtensionTabForProvider(sent.context, sent.text)).toBe("Plain message");
  expect(frame.posted).toEqual([]);
});

it("carries current-tab context beside Auto intake in a draft launch", async () => {
  frame.framed = true;
  const { app, environment, router } = await openThread("sidebar-auto");
  using _environment = environment;
  await using _app = app;
  const draftId = "sidebar-auto-launch" as DraftId;
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, scratch.id), draftId, {
      envMode: "local",
      workspaceExplicit: true,
    });
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  showTab("Reference", "https://news.test/reference");
  await typeMessage("Read the article");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1), { timeout: 8_000 });
  const sent = launches[0]?.initialMessage;
  expect(sent?.text).toBe("Read the article");
  expect(sent?.attachments).toEqual([]);
  expect(sent?.context).toMatchObject({ slubAutoIntake: true });
  const provider = forAutoIntakeProvider(sent!);
  expect(withExtensionTabForProvider(provider.context, provider.text)).toContain(
    "## User request\n\nRead the article\n\nSent from the Slub sidebar in Chrome.",
  );
});

function MicControls({
  session,
  target,
}: {
  session: VoiceInputSession;
  target: VoiceInputTarget;
}) {
  const { state } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const start = () => void session.start(target);
  return (
    <>
      <ComposerSpeechButton state={state} onStart={start} />
      <ComposerSpeechRecordingPill
        state={state}
        progress={null}
        level={0}
        onStart={start}
        onCancel={() => session.cancel()}
        onStop={() => void session.stop()}
        onSkipPostProcessing={() => session.skipPostProcessing()}
      />
    </>
  );
}

it("requests microphone access from the panel and clears the error on mic-ready", async () => {
  frame.framed = true;
  const { app, environment } = await openThread("sidebar-mic");
  using _environment = environment;
  await using _app = app;
  showTab("News", "https://news.test/");
  const session = new VoiceInputSession({
    prepared: null,
    cloudProvider: undefined,
    cloudModel: undefined,
    grantId: "test",
  });
  using _dispose = { [Symbol.dispose]: () => session.dispose() };
  const target: VoiceInputTarget = {
    ownerKey: "test",
    label: null,
    persistent: false,
    open: null,
    readDraft: () => ({ text: "", selection: { start: 0, end: 0 } }),
    commitDraft: vi.fn(),
    readContext: () => ({
      environmentId: ENVIRONMENT_ID,
      projectName: null,
      projectWords: [],
      clientSettings: DEFAULT_CLIENT_SETTINGS,
      cleanup: false,
      cleanupPrepared: null,
    }),
  };
  await using _mic = await render(<MicControls session={session} target={target} />);
  const start = page.getByRole("button", { name: "Start voice input" }).last();
  await userEvent.click(start);
  await expect.element(page.getByText("Mic blocked")).toBeVisible();
  expect(frame.posted.filter(({ type }) => type === "mic-blocked")).toHaveLength(1);
  const allow = page.getByRole("button", { name: "Allow microphone" });
  await userEvent.click(allow);
  expect(frame.posted.filter(({ type }) => type === "mic-blocked")).toHaveLength(2);
  fromPanel({ type: "mic-ready" });
  await expect.element(allow).not.toBeInTheDocument();
  expect(session.state.phase).toBe("idle");
  await expect.element(start).toBeVisible();
});
