import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../web/src/index.css";
import { act, render } from "../../web/test/render";
import { ChatGptVoiceButton, ChatGptVoicePanel } from "../ChatGptVoicePanel";
import { CHATGPT_VOICE_ACTION, CHATGPT_VOICE_TAB } from "../chatGptVoiceConfig";

vi.mock("../../web/src/browser/HostedBrowserWebview", () => ({
  HostedBrowserWebview: ({ initialUrl }: { initialUrl: string }) => (
    <span data-testid="voice-guest" data-url={initialUrl} />
  ),
}));

it("keeps one Voice page through hide and reopen and releases it when closed", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  let menuAction: ((action: string) => void) | undefined;
  let reportState: ((id: string, state: { navStatus: { kind: string } }) => void) | undefined;
  vi.stubGlobal("desktopBridge", {
    onMenuAction(listener: typeof menuAction) {
      menuAction = listener;
      return () => {
        menuAction = undefined;
      };
    },
    preview: {
      onStateChange(listener: typeof reportState) {
        reportState = listener;
        return () => {
          reportState = undefined;
        };
      },
    },
  });
  const preference = "slub:chatgpt-voice-preload";
  localStorage.removeItem(preference);
  try {
    await using screen = await render(
      <>
        <ChatGptVoiceButton />
        <ChatGptVoicePanel />
      </>,
    );
    const guest = screen.getByTestId("voice-guest");
    expect(guest.query()).toBeNull();
    await screen.getByRole("button", { name: "Open ChatGPT Voice" }).click();
    await expect.element(page.getByLabelText("Loading ChatGPT")).toBeVisible();
    const initialGuest = guest.element();
    await act(() => reportState?.(CHATGPT_VOICE_TAB, { navStatus: { kind: "Success" } }));
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    expect(guest.element()).toBe(initialGuest);
    await act(() => menuAction?.(CHATGPT_VOICE_ACTION));
    await expect.element(page.getByRole("dialog", { name: "ChatGPT Voice" })).toBeVisible();
    expect(guest.element()).toBe(initialGuest);
    await page.getByRole("button", { name: "Close ChatGPT page and release microphone" }).click();
    expect(guest.query()).toBeNull();
    expect(localStorage.getItem(preference)).toBeNull();
  } finally {
    localStorage.removeItem(preference);
    vi.unstubAllGlobals();
  }
});
