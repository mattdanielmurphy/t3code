import { createMemoryHistory } from "@tanstack/react-router";
import { VoiceTranscriptionDestination } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { getRenderedAppearance, setAppearanceMode } from "../../web/src/hooks/useTheme";
import { getRouter } from "../../web/src/router";
import { chooseAudioDestination } from "../../web/src/speech/voiceConsent";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { act, render } from "../../web/test/render";

const audio = vi.hoisted(() => ({
  open: vi.fn<(signal: AbortSignal, frame: (pcm: Float32Array) => void) => Promise<unknown>>(),
  transcribe: vi.fn(),
}));
const decodeDestination = Schema.decodeUnknownSync(VoiceTranscriptionDestination);

vi.mock("../../web/src/env", () => ({ isElectron: true }));
vi.mock("../threadVoiceAudio", () => ({ openCallAudio: audio.open }));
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
  audio.open.mockResolvedValue({ decode: vi.fn(), play: vi.fn() });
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
