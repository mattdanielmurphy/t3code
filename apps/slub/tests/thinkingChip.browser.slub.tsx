import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import {
  ComposerEffortColumn,
  describeComposerEffort,
} from "../../web/src/components/chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "../../web/src/components/chat/TraitsPicker";
import { useComposerDraftStore, useComposerThreadDraft } from "../../web/src/composerDraftStore";
import { ThinkingLock } from "../ThinkingLock";

const commands = vi.hoisted(() => ({
  setThreadSelection: vi.fn(),
  updateSettings: vi.fn(),
  settings: {} as Record<string, unknown>,
}));

vi.mock("../../web/src/hooks/useSettings", async (importOriginal) => {
  const { DEFAULT_UNIFIED_SETTINGS } = await import("@t3tools/contracts/settings");
  return {
    ...(await importOriginal<object>()),
    useEnvironmentSettings: () => ({ ...DEFAULT_UNIFIED_SETTINGS, ...commands.settings }),
  };
});
vi.mock("../../web/src/state/entities", () => ({
  useThreadShell: () => ({ projectId: "project-1" }),
  useProject: () => null,
}));
vi.mock("../../web/src/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => commands.setThreadSelection,
}));
vi.mock("../../web/src/state/use-atom-command", () => ({
  useAtomCommand: () => commands.updateSettings,
}));

function ThinkingChip(props: { threadLock?: string }) {
  const environmentId = EnvironmentId.make("thinking-chip-test");
  const ref = scopeThreadRef(environmentId, ThreadId.make("thread"));
  const instanceId = ProviderInstanceId.make("codex");
  const driver = ProviderDriverKind.make("codex");
  const base = {
    instanceId,
    model: "test-model",
    options: props.threadLock
      ? [
          { id: "reasoningEffort", value: props.threadLock },
          { id: "effortLock", value: true },
        ]
      : [{ id: "reasoningEffort", value: "auto" }],
  };
  const draft = useComposerThreadDraft(ref);
  const selection = draft.modelSelectionByProvider[instanceId] ?? base;
  const models = [
    {
      slug: base.model,
      name: "Test model",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Thinking",
            type: "select",
            currentValue: "auto",
            options: [
              { id: "auto", label: "Auto" },
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
        ],
      }),
    },
  ];
  return (
    <ThinkingLock
      environmentId={environmentId}
      routeKind="server"
      routeThreadRef={ref}
      draftId={null}
      driver={driver}
      model={base.model}
      models={models}
      selection={selection}
      threadSelection={base}
      size="xs"
      traits={{
        provider: driver,
        instanceId,
        models,
        model: base.model,
        modelOptions: selection.options,
        threadRef: ref,
      }}
    />
  );
}

const reset = () => {
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  commands.setThreadSelection.mockReset();
  commands.updateSettings.mockReset();
  commands.settings = {};
};

it("explains thinking time without changing the chosen level", async () => {
  reset();
  await using screen = await render(<ThinkingChip />, { router: false });
  const chip = screen.getByRole("button", { name: "Thinking level", exact: true });
  await userEvent.click(chip);
  await userEvent.click(page.getByRole("menuitem", { name: "Learn more" }));
  await expect.element(page.getByText(/Switching models may carry over/u)).toBeVisible();
  await expect.element(chip).toHaveTextContent("Auto");
  expect(commands.setThreadSelection).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
});

it("shows plain Auto before a send, and a picked level for the next message only", async () => {
  reset();
  await using screen = await render(<ThinkingChip />, { router: false }); // no navigation in the chip
  const chip = screen.getByRole("button", { name: "Thinking level", exact: true });
  // No guessed level before Auto has picked one.
  await expect.poll(() => chip.element().textContent).toBe("Auto");
  expect(chip.element().querySelector("svg")).toBeNull();
  await userEvent.click(chip);
  await expect
    .element(page.getByRole("menuitemradio", { name: "Auto", exact: true }))
    .toBeChecked();
  await userEvent.click(
    page.getByRole("menuitemradio", { name: /^high/ }).getByText("high", { exact: true }),
  );
  await expect.element(chip).toHaveTextContent("high");
  expect(chip.element().getAttribute("data-effort-lock")).toBe("next");
  // A one-time pick never writes the thread.
  expect(commands.setThreadSelection).not.toHaveBeenCalled();
  await userEvent.click(chip);
  await expect.element(page.getByRole("menuitemradio", { name: /^high/ })).toBeChecked();
  await userEvent.click(page.getByRole("menuitemradio", { name: "Auto", exact: true }));
  await expect.poll(() => chip.element().textContent).toBe("Auto");
});

it("sets a thread default without changing the project", async () => {
  reset();
  await using screen = await render(<ThinkingChip />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: "Thinking level" }));
  await userEvent.click(page.getByRole("menuitem", { name: /Thread default/u }));
  await userEvent.click(
    page
      .getByRole("group", { name: "Thread default" })
      .getByRole("menuitemradio", { name: "high" }),
  );
  expect(commands.setThreadSelection.mock.calls[0]![0].input.modelSelection.options).toEqual([
    { id: "reasoningEffort", value: "high" },
    { id: "effortLock", value: "high" },
  ]);
  expect(commands.updateSettings).not.toHaveBeenCalled();
});

it("sets a project default without writing the thread", async () => {
  reset();
  await using screen = await render(<ThinkingChip />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: "Thinking level" }));
  await userEvent.click(page.getByRole("menuitem", { name: /Project default/u }));
  await userEvent.click(
    page
      .getByRole("group", { name: "Project default" })
      .getByRole("menuitemradio", { name: "high" }),
  );
  expect(commands.updateSettings.mock.calls[0]![0].input.patch).toEqual({
    slubEffortProjectDefaults: { "project-1": "high" },
  });
  expect(commands.setThreadSelection).not.toHaveBeenCalled();
});

it("returns a thread with a default to inherited thinking", async () => {
  reset();
  await using screen = await render(<ThinkingChip threadLock="high" />, { router: false });
  const chip = screen.getByRole("button", { name: "Thinking level", exact: true });
  await expect.element(chip).toHaveTextContent("high");
  expect(chip.element().querySelector("svg.lucide-lock")).not.toBeNull();
  expect(chip.element().getAttribute("data-effort-lock")).toBe("thread");
  await userEvent.click(chip);
  await expect.element(page.getByRole("menuitemradio", { name: /^high/ })).toBeChecked();
  await userEvent.click(page.getByRole("menuitem", { name: /Thread default/u }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Inherit" }));
  expect(commands.setThreadSelection.mock.calls[0]![0].input.modelSelection.options).toEqual([
    { id: "reasoningEffort", value: "auto" },
    { id: "effortLock", value: false },
  ]);
  expect(commands.updateSettings).not.toHaveBeenCalled();
});

it("shows a project lock with the folder icon", async () => {
  reset();
  commands.settings = { slubEffortProjectLocks: { "project-1": "medium" } };
  await using screen = await render(<ThinkingChip />, { router: false }); // no navigation in the chip
  const chip = screen.getByRole("button", { name: "Thinking level", exact: true });
  await expect.element(chip).toHaveTextContent("medium");
  expect(chip.element().getAttribute("data-effort-lock")).toBe("project");
  expect(chip.element().querySelector("svg.lucide-folder-lock")).not.toBeNull();
});

it("locks a picked level for the thread when the setting is on", async () => {
  reset();
  commands.settings = { slubEffortManualLocksThread: true };
  await using screen = await render(<ThinkingChip />, { router: false }); // no navigation in the chip
  await userEvent.click(screen.getByRole("button", { name: "Thinking level", exact: true }));
  await userEvent.click(
    page.getByRole("menuitemradio", { name: /^high/ }).getByText("high", { exact: true }),
  );
  expect(commands.setThreadSelection.mock.calls[0]![0].input.modelSelection.options).toEqual([
    { id: "reasoningEffort", value: "high" },
    { id: "effortLock", value: "high" },
  ]);
});

it("moves Auto drivers' effort out of the model picker while keeping other options", async () => {
  const traits: TraitsSelectionInput = {
    provider: ProviderDriverKind.make("codex"),
    instanceId: ProviderInstanceId.make("codex"),
    model: "test-model",
    models: [
      {
        slug: "test-model",
        name: "Test model",
        isCustom: false,
        capabilities: createModelCapabilities({
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Thinking",
              type: "select",
              currentValue: "auto",
              options: [
                { id: "auto", label: "Auto" },
                { id: "medium", label: "Medium" },
              ],
            },
            {
              id: "mode",
              label: "Session mode",
              type: "select",
              currentValue: "code",
              options: [{ id: "code", label: "Code" }],
            },
          ],
        }),
      },
    ],
    onModelOptionsChange: () => undefined,
  };
  await using screen = await render(
    <>
      <p role="status">{describeComposerEffort(traits, "label", "sm").suffix}</p>
      <ComposerEffortColumn traits={traits} />
    </>,
    { router: false }, // the picker has no route dependencies
  );
  await expect.element(screen.getByRole("status")).toHaveTextContent("");
  await expect
    .element(screen.getByRole("radio", { name: "Auto", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("radio", { name: "Medium", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText("Session mode", { exact: true })).toBeVisible();
});
