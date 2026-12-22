import { PopoverCreateHandle as createPopoverHandle } from "../../web/src/components/ui/popover";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import { PanelLayoutControls } from "../../web/src/components/chat/PanelLayoutControls";
import { SharedTooltipProvider } from "../../web/src/components/ui/shared-tooltip";
import "../../web/src/index.css";

const mocks = vi.hoisted(() => ({
  asanaCall: vi.fn(async (_environmentId: unknown, input: { action: string }) => ({
    ok: true as const,
    result: {
      connected: true,
      tokenRejected: false,
      feedbackBoardUrl: "https://app.asana.com/0/4242/list",
      card:
        input.action === "feedback"
          ? { name: "Toolbar idea", url: "https://app.asana.com/0/4242/1" }
          : null,
    },
  })),
}));

vi.mock("../asanaStore.ts", () => ({ asanaCall: mocks.asanaCall }));
vi.mock("../AsanaBoard", () => ({ openAsanaSetup: vi.fn() }));
vi.mock("../../web/src/state/environments", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readPrimaryEnvironmentId: () => "feedback-test",
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useParams: () => ({}),
}));

function Toolbar() {
  return (
    <SharedTooltipProvider>
      <PanelLayoutControls
        terminalAvailable
        terminalOpen={false}
        terminalShortcutLabel={null}
        threadPanelShortcutLabel={null}
        rightPanelShortcutLabel={null}
        threadPanelOpen={false}
        threadPanelPresentation="inline"
        threadPanelPopoverHandle={createPopoverHandle()}
        rightPanelAvailable
        rightPanelOpen={false}
        onToggleTerminal={() => {}}
        onToggleThreadPanel={() => {}}
        onToggleRightPanel={() => {}}
      />
    </SharedTooltipProvider>
  );
}

it("shows Feedback, hides thread details by default, and files a card on Enter", async () => {
  await using _screen = await render(<Toolbar />);

  await expect.element(page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Toggle terminal drawer" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Toggle right panel" })).toBeVisible();
  expect(document.querySelector("[data-thread-panel-toggle]")).toBeNull();

  await userEvent.click(page.getByRole("button", { name: "Send feedback" }));
  const box = page.getByRole("textbox", { name: "Feedback" });
  await expect.element(box).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect.element(box).toHaveFocus();
  await userEvent.keyboard("Toolbar idea{Shift>}{Enter}{/Shift}Before -> after");
  await userEvent.keyboard("{Escape}");
  await expect.element(box).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Send feedback" }));
  await expect.element(box).toHaveFocus();
  expect((box.element() as HTMLElement).innerText).toMatch(/^Toolbar idea\n+Before → after$/u);
  const clipboardData = new DataTransfer();
  const png = await new Promise<Blob>((resolve) =>
    document.createElement("canvas").toBlob((blob) => resolve(blob!)),
  );
  clipboardData.items.add(new File([png], "toolbar.png", { type: "image/png" }));
  box
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByAltText("Screenshot to attach")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(mocks.asanaCall).toHaveBeenCalledWith(
      "feedback-test",
      expect.objectContaining({
        action: "feedback",
        text: "Toolbar idea\nBefore → after",
        image: expect.objectContaining({ name: "toolbar.png" }),
      }),
    ),
  );
  expect(
    mocks.asanaCall.mock.calls.filter(([, input]) => input.action === "feedback"),
  ).toHaveLength(1);
  await expect.element(page.getByRole("textbox", { name: "Feedback" })).not.toBeInTheDocument();
});
