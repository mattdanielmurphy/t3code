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

vi.mock("../../web/src/hooks/useSettings", async () => {
  const { DEFAULT_UNIFIED_SETTINGS } = await import("@t3tools/contracts/settings");
  return { useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS };
});
vi.mock("../../web/src/components/settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => [],
}));
vi.mock("../../web/src/state/entities", () => ({
  useThreadShell: () => null,
  useProject: () => null,
}));
vi.mock("../../web/src/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => vi.fn(),
}));

function ThinkingChip(props: { locked?: boolean }) {
  const environmentId = EnvironmentId.make("thinking-chip-test");
  const ref = scopeThreadRef(environmentId, ThreadId.make("thread"));
  const instanceId = ProviderInstanceId.make("codex");
  const driver = ProviderDriverKind.make("codex");
  const base = {
    instanceId,
    model: "test-model",
    options: [{ id: "reasoningEffort", value: props.locked ? "high" : "auto" }],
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

it("picks next-message levels from the thinking chip and returns to Auto", async () => {
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  await using screen = await render(<ThinkingChip />, { router: false }); // no navigation in the chip
  const chip = screen.getByRole("button", { name: "Thinking level lock" });
  await expect.element(chip).toHaveTextContent("Auto · medium");
  expect(chip.element().querySelector("svg")).toBeNull();
  await userEvent.click(chip);
  await expect
    .element(page.getByRole("menuitemradio", { name: "Auto", exact: true }))
    .toBeChecked();
  await userEvent.click(page.getByRole("menuitemradio", { name: "high", exact: true }));
  await expect.element(chip).toHaveTextContent("high");
  expect(chip.element().querySelector("svg")).toBeNull();
  await expect
    .element(page.getByRole("menuitemradio", { name: "high", exact: true }))
    .not.toBeInTheDocument();
  await userEvent.click(chip);
  await expect
    .element(page.getByRole("menuitemradio", { name: "high", exact: true }))
    .toBeChecked();
  await expect
    .element(page.getByRole("menuitem", { name: "Lock high for this thread", exact: true }))
    .toBeVisible();
  await userEvent.click(page.getByRole("menuitemradio", { name: "Auto", exact: true }));
  await expect.element(chip).toHaveTextContent("Auto · medium");
});

it("shows a locked level with its scope icon and offers an unlock", async () => {
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  await using screen = await render(<ThinkingChip locked />, { router: false }); // no navigation in the chip
  const chip = screen.getByRole("button", { name: "Thinking level lock" });
  await expect.element(chip).toHaveTextContent("high");
  expect(chip.element().querySelector("svg.lucide-lock")).not.toBeNull();
  await userEvent.click(chip);
  await expect
    .element(page.getByRole("menuitemradio", { name: "high", exact: true }))
    .toBeChecked();
  await expect
    .element(page.getByRole("menuitem", { name: "Unlock this thread", exact: true }))
    .toBeVisible();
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
