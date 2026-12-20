import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../web/src/index.css";
import { act, render, stubGlobal } from "../../web/test/render";
import { ChatGptVoiceButton, ChatGptVoicePanel } from "../ChatGptVoicePanel";
import { SlubFullControlsSetting } from "../SlubFullControlsSetting";
import { CHATGPT_VOICE_ACTION, CHATGPT_VOICE_TAB } from "../chatGptVoiceConfig";

vi.mock("../../web/src/browser/HostedBrowserWebview", () => ({
  HostedBrowserWebview: ({ initialUrl }: { initialUrl: string }) => (
    <span data-testid="voice-guest" data-url={initialUrl} />
  ),
}));

it("hides the toolbar launcher in simplified desktop, preserves menu fallback, and restores it with Show full controls", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const menuListeners = new Set<(action: string) => void>();
  const stateListeners = new Set<(id: string, state: { navStatus: { kind: string } }) => void>();
  using _bridge = stubGlobal("desktopBridge", {
    getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentEnabled: () => false,
    onMenuAction(listener: (action: string) => void) {
      menuListeners.add(listener);
      return () => {
        menuListeners.delete(listener);
      };
    },
    preview: {
      onStateChange(listener: (id: string, state: { navStatus: { kind: string } }) => void) {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
      },
    },
  });
  const preloadPreference = "slub:chatgpt-voice-preload";
  const fullControlsPreference = "slub:full-controls";
  const previousPreload = localStorage.getItem(preloadPreference);
  const previousFullControls = localStorage.getItem(fullControlsPreference);
  localStorage.removeItem(preloadPreference);
  localStorage.removeItem(fullControlsPreference);
  try {
    await using screen = await render(
      <>
        <SlubFullControlsSetting />
        <ChatGptVoiceButton />
        <ChatGptVoicePanel />
      </>,
    );
    const launcher = screen.getByRole("button", { name: "Open ChatGPT Voice" });
    const fullControlsToggle = screen.getByRole("switch", { name: "Show full controls" });
    const guest = screen.getByTestId("voice-guest");
    const dialog = page.getByRole("dialog", { name: "ChatGPT Voice" });

    expect(launcher.query()).toBeNull();
    expect(guest.query()).toBeNull();

    // Explicit app-menu fallback remains available even when the toolbar launcher is hidden.
    await act(() => {
      for (const listener of menuListeners) listener(CHATGPT_VOICE_ACTION);
    });
    await expect.element(dialog).toBeVisible();
    await expect.element(page.getByLabelText("Loading ChatGPT")).toBeVisible();
    const initialGuest = guest.element();
    await act(() => {
      for (const listener of stateListeners) {
        listener(CHATGPT_VOICE_TAB, { navStatus: { kind: "Success" } });
      }
    });
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    expect(guest.element()).toBe(initialGuest);
    await act(() => {
      for (const listener of menuListeners) listener(CHATGPT_VOICE_ACTION);
    });
    await expect.element(dialog).toBeVisible();
    expect(guest.element()).toBe(initialGuest);
    await page.getByRole("button", { name: "Close ChatGPT page and release microphone" }).click();
    expect(guest.query()).toBeNull();
    expect(localStorage.getItem(preloadPreference)).toBeNull();

    // Turning on Show full controls restores the toolbar launcher and clicking it opens the panel.
    await userEvent.click(fullControlsToggle);
    await expect.element(launcher).toBeVisible();
    await launcher.click();
    await expect.element(dialog).toBeVisible();
    await page.getByRole("button", { name: "Close ChatGPT page and release microphone" }).click();
    expect(guest.query()).toBeNull();

    // Turning Show full controls off hides the toolbar launcher again.
    await userEvent.click(fullControlsToggle);
    await expect.element(launcher).not.toBeInTheDocument();
  } finally {
    if (previousPreload === null) localStorage.removeItem(preloadPreference);
    else localStorage.setItem(preloadPreference, previousPreload);
    if (previousFullControls === null) localStorage.removeItem(fullControlsPreference);
    else localStorage.setItem(fullControlsPreference, previousFullControls);
  }
});
