import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import { AssistantSelectionToolbar } from "../../web/src/components/chat/AssistantSelectionToolbar";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import "../../web/src/index.css";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(async (_input: unknown) => ({ _tag: "Success" })),
  palette: vi.fn(),
}));
vi.mock("../useProjectTagSend", () => ({ useProjectTagSend: () => mocks.dispatch }));
vi.mock("../../web/src/commandPaletteBus", async (original) => ({
  ...(await original<object>()),
  openCommandPalette: mocks.palette,
}));
vi.mock("../../web/src/state/entities", () => ({
  useProjects: () => [],
  useProject: () => null,
  useQuietThreadShell: () => ({
    environmentId: "selection",
    id: "parent",
    title: "Original thread",
    projectId: "source",
    modelSelection: { instanceId: "claude", model: "test-model" },
    runtimeMode: "approval-required",
  }),
}));
vi.mock("../../web/src/hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchWorkspaceRootFor: () => "/scratch",
    openScratchProject: async () => ({ id: "scratch" }),
  }),
}));
vi.mock("../../web/src/state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
  useEnvironment: () => null,
  useEnvironmentProviders: () => new Map(),
}));
// The side agent dialog's model is resolved from this one ready provider.
vi.mock("../../web/src/providerInstances", () => ({
  providerInstanceEntriesFor: () => [
    {
      instanceId: "claude",
      driverKind: "claudeAgent",
      enabled: true,
      installed: true,
      isAvailable: true,
      models: [{ slug: "test-model", name: "Test model" }],
      snapshot: { auth: { status: "authenticated" } },
    },
  ],
}));
vi.mock("../../web/src/components/chat/ProviderModelPicker", () => ({
  ProviderModelPicker: (props: { model: string }) => <span>{props.model}</span>,
}));
vi.mock("../../web/src/components/chat/TraitsPicker", () => ({ TraitsPicker: () => null }));
vi.mock("../../web/src/components/CommandPaletteLookups", () => ({
  useSortedProjectGroups: () => [],
}));
vi.mock("../../web/src/sidebarProjectGrouping", () => ({
  buildSidebarProjectPickerEntries: () =>
    ["Music", "Notes"].map((title) => ({
      group: { displayName: title },
      targetProject: {
        id: title.toLowerCase(),
        environmentId: "selection",
        title,
        workspaceRoot: `/projects/${title}`,
      },
    })),
}));
vi.mock("../../web/src/components/ProjectFavicon", () => ({ ProjectFavicon: () => <span /> }));
const threadRef = {
  environmentId: EnvironmentId.make("selection"),
  threadId: ThreadId.make("parent"),
};
function Selection(props: {
  onCite?: () => boolean;
  onSideChat?: (message: unknown) => Promise<boolean>;
  reason?: string;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setViewport} style={{ padding: 40 }}>
      <p data-assistant-citation-source="answer">Please improve the search</p>
      <AssistantSelectionToolbar
        viewport={viewport}
        threadRef={threadRef}
        onCite={props.onCite ?? (() => true)}
        {...{ onSideChatSelection: props.onSideChat, sideChatDisabledReason: props.reason }}
      />
    </div>
  );
}

it("keeps Comment first, focuses it with Tab and dismisses the whole toolbar with Escape", async () => {
  await using screen = await render(<Selection />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await expect.element(page.getByRole("toolbar", { name: "Selection actions" })).toBeVisible();
  expect(
    [...document.querySelectorAll('[role="toolbar"] button')].map((button) => button.textContent),
  ).toEqual(["Comment", "Side agent", "Send to"]);
  await userEvent.keyboard("{Tab}");
  await expect.element(page.getByRole("button", { name: "Comment on selection" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();
});

it("opens a comment with the captured source anchor", async () => {
  const cite = vi.fn(() => true);
  await using screen = await render(<Selection onCite={cite} />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await userEvent.click(page.getByRole("button", { name: "Comment on selection" }));
  expect(cite).toHaveBeenCalledWith(
    expect.objectContaining({ text: "Please improve the search" }),
    expect.objectContaining({ source: expect.any(HTMLElement), range: expect.any(Range) }),
  );
});

it.each(["light", "dark"])("renders the opaque, non-glass toolbar in %s mode", async (theme) => {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    await using screen = await render(<Selection onSideChat={async () => true} />);
    await userEvent.tripleClick(screen.getByText("Please improve the search"));
    const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
    await expect.element(toolbar).toBeVisible();
    // Matches the paragraph toolbar: an opaque popover surface, no glass or fade.
    expect((toolbar.element() as HTMLElement).className).not.toMatch(/surface-glass|opacity-80/u);
    expect((toolbar.element() as HTMLElement).className).toContain("bg-popover");
    await toolbar.screenshot({ path: `../tmp/selection-toolbar-${theme}.png` });
  } finally {
    document.documentElement.classList.remove("dark");
  }
});

it("opens the side agent dialog and starts the agent with Enter", async () => {
  const side = vi.fn(async (_message: unknown) => true);
  await using screen = await render(<Selection onSideChat={side} />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await userEvent.click(page.getByRole("button", { name: "Side agent", exact: true }));
  const instructions = page.getByRole("textbox", { name: "Instructions for the side agent" });
  await expect.element(instructions).toBeVisible();
  expect(side).not.toHaveBeenCalled();
  await expect.element(instructions).toHaveAttribute("contenteditable", "true");
  await userEvent.click(instructions);
  await userEvent.keyboard("Make it fuzzy{Shift>}{Enter}{/Shift}Check A -> B");
  expect(side).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(side).toHaveBeenCalledOnce());
  const message = side.mock.calls[0]?.[0] as unknown as {
    text: string;
    launch: { destination: string; modelSelection: { instanceId: string; model: string } };
  };
  expect(collectAssistantCitations(message.text)[0]?.citation).toMatchObject({
    ...threadRef,
    messageId: "answer",
    text: "Please improve the search",
  });
  expect(message.text).toMatch(/\n\nMake it fuzzy\nCheck A → B$/u);
  expect(message.launch.destination).toBe("side-chat");
  expect(message.launch.modelSelection).toMatchObject({
    instanceId: "claude",
    model: "test-model",
  });
});

it("shows the same side-chat disabled reason", async () => {
  await using screen = await render(<Selection reason="Side chats cannot start side chats." />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  const button = page.getByRole("button", { name: "Side agent", exact: true });
  await expect.element(button).toBeDisabled();
  await expect
    .element(button)
    .toHaveAttribute("aria-description", "Side chats cannot start side chats.");
});

it("uses the shared picker, filters projects and dispatches a new thread without navigating", async () => {
  mocks.dispatch.mockClear();
  await using screen = await render(<Selection />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await userEvent.click(page.getByRole("button", { name: "Send to", exact: true }));
  await expect.element(page.getByTestId("slub-send-target-picker")).toBeVisible();
  await userEvent.keyboard("{Tab}");
  expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
  await userEvent.click(page.getByRole("combobox"));
  expect(
    [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent),
  ).toEqual(
    expect.arrayContaining([
      expect.stringContaining("Triage: queue it"),
      expect.stringContaining("Triage: do it now"),
      expect.stringContaining("Music"),
      expect.stringContaining("Notes"),
      expect.stringContaining("New project…"),
    ]),
  );
  await userEvent.fill(page.getByRole("combobox"), "mus");
  await expect.element(page.getByRole("option", { name: /Music/u })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Notes/u })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("option", { name: /Music/u }));
  expect(mocks.dispatch).toHaveBeenCalledWith(
    expect.objectContaining({
      notifyStarted: true,
      plan: [
        expect.objectContaining({
          target: "new",
          projectId: "music",
          text: expect.stringContaining(
            "From thread: Original thread\n\n> Please improve the search",
          ),
        }),
      ],
    }),
  );
  expect(screen.router?.state.location.pathname).toBe("/");
});

it.each([true, false])("sends the selection to Auto intake (queue: %s)", async (queue) => {
  mocks.dispatch.mockClear();
  await using screen = await render(<Selection />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await userEvent.click(page.getByRole("button", { name: "Send to", exact: true }));
  await userEvent.click(
    page.getByRole("option", { name: queue ? "Triage: queue it" : "Triage: do it now" }),
  );
  await expect.poll(() => mocks.dispatch.mock.calls.length).toBe(1);
  const input = mocks.dispatch.mock.calls[0]?.[0] as unknown as {
    plan: { projectId: string; text: string; autoIntake?: boolean }[];
  };
  expect(input.plan[0]?.projectId).toBe("scratch");
  expect(input.plan[0]?.autoIntake).toBe(true);
  expect(input.plan[0]?.text).not.toContain("Auto intake agent");
  expect(input.plan[0]?.text.startsWith("/queue ")).toBe(queue);
  expect(input.plan[0]?.text.endsWith("Do this.")).toBe(!queue);
});

it("keeps New project in the existing add-project flow and sends to its result", async () => {
  mocks.dispatch.mockClear();
  mocks.palette.mockClear();
  await using screen = await render(<Selection />);
  await userEvent.tripleClick(screen.getByText("Please improve the search"));
  await userEvent.click(page.getByRole("button", { name: "Send to", exact: true }));
  await userEvent.click(page.getByRole("option", { name: /New project/u }));
  expect(mocks.palette).toHaveBeenCalledWith(expect.objectContaining({ open: "add-project" }));
  const detail = mocks.palette.mock.calls[0]?.[0] as {
    onProjectPicked: (ref: { environmentId: string; projectId: string }) => Promise<void>;
  };
  await detail.onProjectPicked({ environmentId: "selection", projectId: "new-project" });
  expect(mocks.dispatch).toHaveBeenCalledWith(
    expect.objectContaining({ plan: [expect.objectContaining({ projectId: "new-project" })] }),
  );
});
