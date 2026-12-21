import { createMemoryHistory } from "@tanstack/react-router";
import { IssueTrackerKind, VoiceTranscriptionDestination } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRenderedAppearance, setAppearanceMode } from "../../web/src/hooks/useTheme";
import { getRouter } from "../../web/src/router";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { chooseAudioDestination } from "../../web/src/speech/voiceConsent";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { act, render, stubGlobal } from "../../web/test/render";
import { CHATGPT_VOICE_ACTION } from "../chatGptVoiceConfig";

beforeEach(() => appAtomRegistry.reset());

const audio = vi.hoisted(() => ({
  open: vi.fn<(signal: AbortSignal, frame: (pcm: Float32Array) => void) => Promise<unknown>>(),
  transcribe: vi.fn(),
  decide: vi.fn(async () => ({ action: "thread", answer: "" })),
  synth: vi.fn((_connection: unknown, text: string) =>
    Effect.succeed(new TextEncoder().encode(text)),
  ),
}));
const decodeDestination = Schema.decodeUnknownSync(VoiceTranscriptionDestination);

vi.mock("../../web/src/env", () => ({ isElectron: true }));
vi.mock("../voiceDecisionClient", () => ({ decideVoiceTurn: audio.decide }));
vi.mock("../threadVoiceAudio", () => ({ openCallAudio: audio.open }));
vi.mock("../../web/src/browser/HostedBrowserWebview", () => ({
  HostedBrowserWebview: ({ initialUrl }: { initialUrl: string }) => (
    <span data-testid="voice-guest" data-url={initialUrl} />
  ),
}));
vi.mock("../../web/src/state/environments", async (original) => {
  const actual = await original<typeof import("../../web/src/state/environments")>();
  return {
    ...actual,
    useEnvironment(id: Parameters<typeof actual.useEnvironment>[0]) {
      const environment = actual.useEnvironment(id);
      const serverConfig = environment?.serverConfig;
      return serverConfig
        ? {
            ...environment,
            serverConfig: {
              ...serverConfig,
              environment: {
                ...serverConfig.environment,
                capabilities: {
                  ...serverConfig.environment.capabilities,
                  voiceTranscription: true,
                  cloudVoiceTranscription: true,
                },
              },
            },
          }
        : environment;
    },
  };
});
vi.mock("@t3tools/client-runtime/voice-input", async (original) => ({
  ...(await original<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: () => Effect.succeed({ supported: true, state: "ready" }),
  transcribeEnvironmentPcm: audio.transcribe,
  synthesizeSpeech: audio.synth,
}));
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("shows voice call words at the caret beside Dictate and preserves the typed draft", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const play = vi.fn();
  audio.open.mockResolvedValue({
    decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
    play,
  });
  audio.transcribe
    .mockReturnValueOnce(Effect.succeed({ text: "spoken" }))
    .mockReturnValue(Effect.succeed({ text: "spoken words" }));
  const first = threadWithHistory("voice-first", 1);
  const second = threadWithHistory("voice-second", 1);
  using _environment = installFakeEnvironment([first, second], { acceptCommands: true });
  chooseAudioDestination(
    decodeDestination({
      kind: "cloud",
      provider: "slub",
      environmentId: ENVIRONMENT_ID,
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  try {
    await router.load();
    await page.viewport(1280, 800);
    await using _app = await render(<AppRoot router={router} />, { router: false });
    const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
    const mic = page.getByRole("button", { name: "Start voice input", exact: true });
    const panel = page.getByRole("group", { name: "Thread voice call" });
    const editor = page.getByRole("textbox", { name: `Message ${first.title}` });
    const start = page.getByRole("button", { name: "Start call", exact: true });
    const yourTurn = page.getByRole("button", { name: "Your Turn", exact: true });
    const hangUp = page.getByRole("button", { name: "Hang up", exact: true });
    const transcript = () => editor.element().querySelector<HTMLElement>("[data-call-transcript]");

    await expect.element(editor).toBeVisible();
    await expect.element(mic).toBeVisible();
    await expect.element(call).toBeVisible();
    expect(call.element().textContent?.trim()).toBe("");
    expect(call.element().parentElement).toBe(mic.element().parentElement);
    expect(mic.element().nextElementSibling).toBe(call.element());
    expect(call.element().closest("[data-chat-composer-footer]")).not.toBeNull();
    expect(
      document.querySelector("#chat-header [aria-label='Voice call in this thread']"),
    ).toBeNull();

    await userEvent.click(editor);
    await userEvent.keyboard("Keep this draft");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    const surface = call.element().closest("[data-chat-composer-surface]")!;
    expect(audio.open).not.toHaveBeenCalled();
    await call.click();
    expect(start.query()).toBeNull();
    expect(call.query()).toBeNull();
    expect(mic.query()).toBeNull();
    await expect.element(panel.getByText("Listening")).toBeVisible();
    await expect.element(yourTurn).toBeDisabled();
    await expect.element(hangUp).toBeVisible();
    expect(panel.element().closest("[data-chat-composer-footer]")).not.toBeNull();
    expect(panel.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
      editor.element().getBoundingClientRect().bottom,
    );
    if (import.meta.env.VITE_SLUB_CALL_SHOTS) {
      await page
        .elementLocator(surface)
        .screenshot({ path: "../tmp/call-composer/wide-light.png" });
    }
    await page.viewport(740, 800);
    await vi.waitFor(() => {
      const bounds = surface.getBoundingClientRect();
      const panelBounds = panel.element().getBoundingClientRect();
      expect(panelBounds.width).toBeGreaterThan(0);
      expect(panelBounds.left).toBeGreaterThanOrEqual(bounds.left);
      expect(panelBounds.right).toBeLessThanOrEqual(bounds.right);
    });

    const [signal, frame] = audio.open.mock.calls[0]!;
    const speech = new Float32Array(800).fill(0.05);
    const silence = new Float32Array(800);
    const say = () =>
      act(() => {
        for (let i = 0; i < 6; i++) frame(speech);
        for (let i = 0; i < 8; i++) frame(silence);
      });
    const callTurns = () =>
      dispatchedCommands().filter((command) => command.type === "message.dispatch");

    await say();
    await vi.waitFor(() => expect(transcript()?.textContent).toBe("spoken "));
    expect(transcript()?.previousSibling?.textContent).toBe("Keep this ");
    expect(transcript()?.nextSibling?.textContent).toBe("draft");
    expect(callTurns()).toHaveLength(0);
    if (import.meta.env.VITE_SLUB_CALL_SHOTS) {
      try {
        setAppearanceMode("dark");
        await vi.waitFor(() => expect(getRenderedAppearance()).toBe("dark"));
        await page
          .elementLocator(surface)
          .screenshot({ path: "../tmp/call-composer/narrow-dark.png" });
      } finally {
        setAppearanceMode("system");
      }
    }
    await act(() => {
      for (let i = 0; i < 5; i++) frame(speech);
      for (let i = 0; i < 25; i++) frame(silence);
    });
    await vi.waitFor(() => expect(callTurns()).toHaveLength(1));
    expect(callTurns()[0]).toMatchObject({
      threadId: first.id,
      dispatchMode: { type: "queue_after_active" },
      text: "spoken words",
      attachments: [],
    });
    await vi.waitFor(() => expect(transcript()).toBeNull());
    expect(editor.element()).toHaveTextContent("Keep this draft");

    await say();
    await vi.waitFor(() => expect(transcript()).not.toBeNull());
    await hangUp.click();
    expect(signal.aborted).toBe(true);
    expect(transcript()).toBeNull();
    await expect.element(mic).toBeEnabled();
    await expect.element(call).toBeVisible();

    await call.click();
    await expect.element(panel.getByText("Listening")).toBeVisible();
    const [nextSignal, nextFrame] = audio.open.mock.calls[1]!;
    // A pause at the end of a clause must not turn the question into a message.
    audio.transcribe
      .mockReturnValueOnce(Effect.succeed({ text: "How many days" }))
      .mockReturnValueOnce(Effect.succeed({ text: "are in a week?" }));
    audio.decide
      .mockResolvedValueOnce({ action: "hold", answer: "" })
      .mockResolvedValueOnce({ action: "direct", answer: "Seven." });
    const pause = () =>
      act(() => {
        for (let i = 0; i < 6; i++) nextFrame(speech);
        for (let i = 0; i < 32; i++) nextFrame(silence);
      });
    await pause();
    await vi.waitFor(() => expect(transcript()?.textContent).toContain("How many days"));
    await expect.element(yourTurn).toBeEnabled();
    expect(callTurns()).toHaveLength(1);
    await pause();
    await vi.waitFor(() =>
      expect(play).toHaveBeenCalledWith("Seven.", expect.anything(), expect.anything()),
    );
    expect(audio.decide).toHaveBeenLastCalledWith(
      ENVIRONMENT_ID,
      expect.objectContaining({
        text: "How many days are in a week?",
        finished: false,
      }),
      expect.any(AbortSignal),
    );
    expect(callTurns()).toHaveLength(1);
    expect(editor.element()).toHaveTextContent("Keep this draft");
    await act(() => {
      for (let i = 0; i < 40; i++) nextFrame(speech);
    });
    await vi.waitFor(() => expect(transcript()).not.toBeNull());
    await router.navigate({ href: `/${ENVIRONMENT_ID}/${second.id}` });
    await expect
      .element(page.getByRole("textbox", { name: `Message ${second.title}` }))
      .toBeVisible();
    expect(nextSignal.aborted).toBe(true);
    await expect.element(panel).not.toBeInTheDocument();
    expect(document.querySelector("[data-call-transcript]")).toBeNull();
    expect(callTurns()).toHaveLength(1);
  } finally {
    chooseAudioDestination(null);
    vi.restoreAllMocks();
  }
});

it("hides the competing ChatGPT Voice toolbar launcher in simplified Slub desktop while keeping one-click thread call, Dictate, Hootie, and explicit fallbacks", async () => {
  audio.open.mockReset();
  audio.transcribe.mockReset();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  audio.open.mockResolvedValue({ decode: vi.fn(), play: vi.fn() });
  audio.transcribe.mockReturnValue(Effect.succeed({ text: "hello" }));

  const menuListeners = new Set<(action: string) => void>();
  const noopUnsubscribe = () => {};
  const desktopBridge = {
    getAppBranding: () => null,
    getRelayTelemetryEnabled: () => false,
    getClientPlatform: () => "darwin",
    getSystemLocale: () => "en-US",
    getPreferredSystemLanguages: () => ["en-US"],
    setNotificationBadge: async () => {},
    getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
    setClientSettings: async () => {},
    getConnectionCatalog: async () => null,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentBearerToken: async () => null,
    getLocalEnvironmentEnabled: () => true,
    getWindowFullscreenState: () => false,
    onWindowFullscreenStateChange: () => noopUnsubscribe,
    getWindowZoomFactor: () => 1,
    setTheme: async () => {},
    listPendingSnapShots: async () => [],
    onSnapShotEvent: () => noopUnsubscribe,
    onSshPasswordPrompt: () => noopUnsubscribe,
    onSshPasswordPromptSettled: () => noopUnsubscribe,
    onQuitShortcut: () => noopUnsubscribe,
    onTrackpadScrollBegin: () => noopUnsubscribe,
    onTrackpadScrollEnd: () => noopUnsubscribe,
    onNotificationBadgeClear: () => noopUnsubscribe,
    onUpdateState: () => noopUnsubscribe,
    webLinks: {
      setReady: async () => {},
      onOpen: () => noopUnsubscribe,
    },
    appActivation: {
      setReady: async () => {},
      complete: async () => {},
      onRequest: () => noopUnsubscribe,
    },
    onMenuAction(listener: (action: string) => void) {
      menuListeners.add(listener);
      return () => {
        menuListeners.delete(listener);
      };
    },
    preview: {
      onStateChange: () => noopUnsubscribe,
      onOpenLink: () => noopUnsubscribe,
      onPointerEvent: () => noopUnsubscribe,
      onTunnelAccessRequest: () => noopUnsubscribe,
      setAnnotationTheme: async () => {},
      setForwardedShortcuts: async () => {},
    },
  };

  const fullControlsKey = "slub:full-controls";
  const preloadKey = "slub:chatgpt-voice-preload";
  const sidebarKey = "chat_thread_sidebar_open";
  const previousFullControls = localStorage.getItem(fullControlsKey);
  const previousPreload = localStorage.getItem(preloadKey);
  const previousSidebar = localStorage.getItem(sidebarKey);
  localStorage.removeItem(fullControlsKey);
  localStorage.removeItem(preloadKey);
  localStorage.setItem(sidebarKey, "true");

  const thread = threadWithHistory("voice-simplified", 1);
  using _environment = installFakeEnvironment(
    [
      thread,
      {
        ...threadWithHistory("linked", 1),
        issues: [
          {
            projectId: PROJECT_ID,
            tracker: IssueTrackerKind.make("linear"),
            host: "linear.app",
            scope: "WEB",
            key: "WEB-123",
            url: "https://linear.app/example/issue/WEB-123/add-keyboard-support",
            source: "manual",
            linkedAt: "2026-01-01T00:00:00.000Z",
            displayKey: "#123",
            title: "Add keyboard support",
          },
        ],
        pullRequests: [
          {
            host: "github.com",
            repository: "pingdotgg/t3code",
            number: 124,
            url: "https://github.com/pingdotgg/t3code/pull/124",
            source: "manual",
            linkedAt: "2026-01-01T00:00:00.000Z",
            snapshot: null,
            stack: null,
          },
        ],
      },
    ],
    { acceptCommands: true },
  );
  chooseAudioDestination(
    decodeDestination({
      kind: "cloud",
      provider: "slub",
      environmentId: ENVIRONMENT_ID,
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  try {
    await router.load();
    // Let the router discover the fixture through its same-origin environment endpoint.
    using _bridge = stubGlobal("desktopBridge", desktopBridge);
    await page.viewport(1280, 800);
    await using _app = await render(<AppRoot router={router} />, { router: false });

    const linkedBadges = () =>
      document.querySelectorAll(
        '[data-sidebar-row] [aria-label^="PR #124"], [data-sidebar-row] [aria-label^="Issue #123"]',
      );
    const competingLauncher = page.getByRole("button", { name: "Open ChatGPT Voice", exact: true });
    const hootie = page.getByRole("button", { name: "Hootie", exact: true });
    const mic = page.getByRole("button", { name: "Start voice input", exact: true });
    const call = page.getByRole("button", { name: "Voice call in this thread", exact: true });
    const panel = page.getByRole("group", { name: "Thread voice call" });
    const hangUp = page.getByRole("button", { name: "Hang up", exact: true });
    const voiceDialog = page.getByRole("dialog", { name: "ChatGPT Voice" });

    // Simplified normal Slub desktop hides the competing corner/toolbar launcher and its extra inset.
    await expect.element(mic).toBeVisible();
    await expect.element(call).toBeVisible();
    await expect.element(hootie).toBeVisible();
    expect(competingLauncher.query()).toBeNull();
    expect(linkedBadges()).toHaveLength(0);
    expect(document.querySelector("[data-slub-chatgpt-voice-button]")).toBeNull();
    const sidebarWrapper = document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]');
    const singleButtonInset =
      "calc(var(--workspace-controls-left) + var(--workspace-titlebar-control-size) + var(--workspace-titlebar-control-gap))";
    expect(sidebarWrapper?.style.getPropertyValue("--workspace-titlebar-content-left")).toBe(
      singleButtonInset,
    );

    // One-click active-thread call beside Dictate works immediately with mocked media.
    expect(call.element().parentElement).toBe(mic.element().parentElement);
    expect(mic.element().nextElementSibling).toBe(call.element());
    await call.click();
    expect(audio.open).toHaveBeenCalledTimes(1);
    await expect.element(panel.getByText("Listening")).toBeVisible();
    const [signal] = audio.open.mock.calls[0]!;
    await hangUp.click();
    expect(signal.aborted).toBe(true);
    await expect.element(mic).toBeVisible();
    await expect.element(call).toBeVisible();

    // Explicit app-menu fallback still opens ChatGPT Voice while the toolbar launcher stays hidden.
    await act(() => {
      for (const listener of menuListeners) listener(CHATGPT_VOICE_ACTION);
    });
    await expect.element(voiceDialog).toBeVisible();
    await page.getByRole("button", { name: "Close ChatGPT page and release microphone" }).click();
    await expect.element(voiceDialog).not.toBeInTheDocument();

    // Enabling Show full controls in Appearance Settings restores the corner/toolbar launcher.
    await router.navigate({ href: "/settings/appearance" });
    const showFullControls = page.getByRole("switch", { name: "Show full controls" });
    await expect.element(showFullControls).toBeVisible();
    await userEvent.click(showFullControls);
    await router.navigate({ href: `/${ENVIRONMENT_ID}/${thread.id}` });
    await expect.element(competingLauncher).toBeVisible();
    await expect.poll(() => linkedBadges().length).toBe(2);
    expect(sidebarWrapper?.style.getPropertyValue("--workspace-titlebar-content-left")).toContain(
      "2 * var(--workspace-titlebar-control-size)",
    );
    await competingLauncher.click();
    await expect.element(voiceDialog).toBeVisible();
    await page.getByRole("button", { name: "Close ChatGPT page and release microphone" }).click();
    await expect.element(voiceDialog).not.toBeInTheDocument();

    // Disabling Show full controls hides the corner/toolbar launcher and tightens the titlebar inset again.
    await router.navigate({ href: "/settings/appearance" });
    await userEvent.click(page.getByRole("switch", { name: "Show full controls" }));
    await router.navigate({ href: `/${ENVIRONMENT_ID}/${thread.id}` });
    await expect.element(call).toBeVisible();
    expect(competingLauncher.query()).toBeNull();
    expect(linkedBadges()).toHaveLength(0);
    expect(sidebarWrapper?.style.getPropertyValue("--workspace-titlebar-content-left")).toBe(
      singleButtonInset,
    );
  } finally {
    chooseAudioDestination(null);
    if (previousFullControls === null) localStorage.removeItem(fullControlsKey);
    else localStorage.setItem(fullControlsKey, previousFullControls);
    if (previousPreload === null) localStorage.removeItem(preloadKey);
    else localStorage.setItem(preloadKey, previousPreload);
    if (previousSidebar === null) localStorage.removeItem(sidebarKey);
    else localStorage.setItem(sidebarKey, previousSidebar);
    vi.restoreAllMocks();
  }
});
