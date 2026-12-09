import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../web/src/index.css";
import { SidebarProvider } from "../../web/src/components/ui/sidebar";
import { act, render } from "../../web/test/render";
import { DotThreadHost, DotThreadSidebarItem } from "../DotThread";
import { CHATGPT_VOICE_TAB } from "../chatGptVoiceConfig";
import { DOT_CHAT_ACTION, DOT_CHAT_PATH, DOT_CHAT_TAB, DOT_CHAT_URL } from "../dotChatConfig";

vi.mock("../../web/src/browser/HostedBrowserWebview", () => ({
  HostedBrowserWebview: ({
    initialUrl,
    profileId,
    localOnly,
  }: {
    initialUrl: string;
    profileId: string;
    localOnly: boolean;
  }) => (
    <span
      data-testid="dot-guest"
      data-url={initialUrl}
      data-profile={profileId}
      data-local-only={localOnly}
    />
  ),
}));

it("opens Hootie as a thread and keeps the same signed-in page when navigating back", async () => {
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
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <nav>
          <DotThreadSidebarItem />
        </nav>
        <Outlet />
        <DotThreadHost />
      </SidebarProvider>
    ),
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <main>First thread</main>,
  });
  const hootie = createRoute({
    getParentRoute: () => root,
    path: DOT_CHAT_PATH,
    component: () => null,
  });
  const history = createMemoryHistory();
  const router = createRouter({ routeTree: root.addChildren([index, hootie]), history });
  const guest = page.getByTestId("dot-guest");
  const thread = page.getByRole("main", { name: "Hootie" });
  const row = page.getByRole("button", { name: "Hootie", exact: true });
  try {
    await page.viewport(1280, 800);
    // This fixture owns routing so it can exercise sidebar and browser history navigation.
    await using _screen = await render(<RouterProvider router={router} />, { router: false });
    await expect.element(page.getByRole("main")).toHaveTextContent("First thread");
    expect(guest.query()).toBeNull();

    await row.click();
    expect(router.state.location.pathname).toBe(DOT_CHAT_PATH);
    await expect.element(row).toHaveAttribute("aria-current", "page");
    await expect.element(thread.getByLabelText("Loading Hootie")).toBeVisible();
    await expect.element(guest).toHaveAttribute("data-url", DOT_CHAT_URL);
    await expect.element(guest).toHaveAttribute("data-profile", CHATGPT_VOICE_TAB);
    await expect.element(guest).toHaveAttribute("data-local-only", "true");
    const initialGuest = guest.element();
    await act(() => reportState?.(DOT_CHAT_TAB, { navStatus: { kind: "Success" } }));
    const surface = thread.element().querySelector(`[data-browser-surface-slot="${DOT_CHAT_TAB}"]`);
    expect(surface?.getBoundingClientRect().height).toBeGreaterThan(0);

    history.back();
    await expect.element(page.getByRole("main")).toHaveTextContent("First thread");
    expect(thread.query()).toBeNull();
    expect(guest.element()).toBe(initialGuest);
    await act(() => menuAction?.(DOT_CHAT_ACTION));
    await expect.element(thread).toBeVisible();
    expect(guest.element()).toBe(initialGuest);

    await act(() => reportState?.(DOT_CHAT_TAB, { navStatus: { kind: "LoadFailed" } }));
    await thread.getByRole("button", { name: "Reload Hootie" }).click();
    await expect.element(thread.getByLabelText("Loading Hootie")).toBeVisible();
    expect(guest.element()).not.toBe(initialGuest);
  } finally {
    vi.unstubAllGlobals();
  }
});
