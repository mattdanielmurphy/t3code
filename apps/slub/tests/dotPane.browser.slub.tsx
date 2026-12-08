import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../web/src/index.css";
import { act, render } from "../../web/test/render";
import { DotPane, DotPaneButton } from "../DotPane";
import { DOT_CHAT_ACTION, DOT_CHAT_TAB, DOT_CHAT_URL } from "../dotChatConfig";

vi.mock("../../web/src/browser/HostedBrowserWebview", () => ({
  HostedBrowserWebview: ({ initialUrl }: { initialUrl: string }) => (
    <span data-testid="dot-guest" data-url={initialUrl} />
  ),
}));

it("keeps the account's Dot open through workspace changes, hiding, and resizing", async () => {
  let menuAction: ((action: string) => void) | undefined;
  let reportState: ((id: string, state: { navStatus: { kind: string } }) => void) | undefined;
  const preference = "slub:dot-open";
  localStorage.removeItem(preference);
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
  const workspace = (name: string, appModalPath?: string) => (
    <div className="flex h-dvh">
      <main className="min-w-0 flex-1">
        <DotPaneButton />
        <h1>{name}</h1>
      </main>
      <DotPane appModalPath={appModalPath} />
    </div>
  );
  try {
    await page.viewport(1280, 800);
    await using screen = await render(workspace("First thread"));
    const guest = screen.getByTestId("dot-guest");
    expect(guest.query()).toBeNull();
    await screen.getByRole("button", { name: "Open Dot", exact: true }).click();
    await expect.element(guest).toHaveAttribute("data-url", DOT_CHAT_URL);
    const initialGuest = guest.element();
    await act(() => reportState?.(DOT_CHAT_TAB, { navStatus: { kind: "Success" } }));
    const pane = screen.getByRole("complementary", { name: "Dot" });
    await expect.element(pane).toBeVisible();
    const mainBox = screen.getByRole("main").element().getBoundingClientRect();
    expect(pane.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(mainBox.right);

    await screen.rerender(workspace("Second thread"));
    await expect.element(pane).toBeVisible();
    expect(guest.element()).toBe(initialGuest);

    await screen.rerender(workspace("Settings", "/settings/keybindings"));
    const sheet = page.getByRole("dialog", { name: "Dot" });
    expect(sheet.query()).toBeNull();
    await act(() => menuAction?.(DOT_CHAT_ACTION));
    await expect.element(sheet).toBeVisible();
    const sheetViewport = sheet.element().closest('[data-slot="sheet-viewport"]')!;
    expect(Number(getComputedStyle(sheetViewport).zIndex)).toBeGreaterThan(50);
    expect(guest.element()).toBe(initialGuest);
    await sheet.getByRole("button", { name: "Hide Dot" }).click();
    await screen.rerender(workspace("Second thread"));
    await expect.element(pane).toBeVisible();

    await pane.getByRole("button", { name: "Hide Dot" }).click();
    await expect.element(pane).not.toBeInTheDocument();
    expect(guest.element()).toBe(initialGuest);
    expect(localStorage.getItem(preference)).toBe("false");

    await page.viewport(640, 600);
    await act(() => menuAction?.(DOT_CHAT_ACTION));
    await expect.element(sheet).toBeVisible();
    expect(guest.element()).toBe(initialGuest);
    expect(localStorage.getItem(preference)).toBe("true");
  } finally {
    localStorage.removeItem(preference);
    vi.unstubAllGlobals();
  }
});
