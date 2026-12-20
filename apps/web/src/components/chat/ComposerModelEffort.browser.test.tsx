import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("shows the selected Codex tier's description and sends the catalog id", async () => {
  const description = "1.5× speed · No extra cost until Jan 1 UTC";
  const changes: Array<ReadonlyArray<ProviderOptionSelection> | undefined> = [];
  const model = {
    slug: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          currentValue: "priority",
          options: [
            { id: "default", label: "Standard" },
            { id: "priority", label: "Fast", isDefault: true, description },
          ],
        },
      ],
    }),
  };
  await using screen = await render(
    <SharedTooltipProvider>
      <div className="p-24">
        <ComposerPickerFooter
          traits={{
            provider: ProviderDriverKind.make("codex"),
            instanceId: ProviderInstanceId.make("codex"),
            models: [model],
            model: model.slug,
            modelOptions: [],
            onModelOptionsChange: (next) => changes.push(next),
          }}
          runtimeMode="full-access"
          runtimeModeOptions={[]}
          onRuntimeModeChange={() => {}}
        />
      </div>
    </SharedTooltipProvider>,
    { router: false },
  );
  const fast = screen.getByRole("radio", { name: "Fast" });
  await expect.element(fast).toHaveAttribute("aria-checked", "true");
  await userEvent.hover(fast);
  await expect.element(page.getByText(description)).toBeVisible();
  await userEvent.click(screen.getByRole("radio", { name: "Standard" }));
  expect(changes.at(-1)).toContainEqual({ id: "serviceTier", value: "default" });
});

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const levels = screen.getByRole("radiogroup", { name: "Thinking" });
  await expect.element(levels.getByRole("radio")).toHaveLength(3);
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();

  // Up and Down walk from the levels through the option rows without opening their menus.
  await userEvent.tab();
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("focuses a reasoning level by its first letter without selecting it", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  await userEvent.tab();
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("l");
  await expect.element(screen.getByRole("radio", { name: "Low" })).toHaveFocus();
  await expect
    .element(screen.getByRole("radio", { name: "Medium" }))
    .toHaveAttribute("aria-checked", "true");
  for (const key of ["{Control>}h{/Control}", "{Meta>}h{/Meta}", "{Alt>}h{/Alt}", "{Delete}"]) {
    await userEvent.keyboard(key);
    await expect.element(screen.getByRole("radio", { name: "Low" })).toHaveFocus();
  }
  await userEvent.keyboard("H");
  await expect.element(screen.getByRole("radio", { name: "High" })).toHaveFocus();
  // Wraps past the last level back to the first match.
  await userEvent.keyboard("m");
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("h{Enter}");
  await expect
    .element(screen.getByRole("radio", { name: "High" }))
    .toHaveAttribute("aria-checked", "true");
});

const claudeModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High", isDefault: true },
            { id: "xhigh", label: "Extra High" },
            { id: "max", label: "Max" },
          ],
        },
        { id: "ultracode", label: "Ultracode", type: "boolean" },
      ],
    }),
  },
];

function ClaudeColumn(props: { initial: ReadonlyArray<ProviderOptionSelection> }) {
  const [options, setOptions] = useState(props.initial);
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn
          traits={{
            provider: ProviderDriverKind.make("claudeAgent"),
            instanceId: ProviderInstanceId.make("claudeAgent"),
            models: claudeModels,
            model: "claude-opus-5-5",
            modelOptions: options,
            onModelOptionsChange: (next) => setOptions(next ?? []),
          }}
        />
      </div>
      <p role="status">{JSON.stringify(options)}</p>
    </>
  );
}

it("hides Max and Ultracode until picked, and leaving Ultracode turns it off", async () => {
  await using screen = await render(<ClaudeColumn initial={[]} />, { router: false }); // no routes involved
  const levels = screen.getByRole("radiogroup", { name: "Reasoning" });
  await expect.element(levels.getByRole("radio")).toHaveLength(3);
  await expect.element(screen.getByRole("radio", { name: "Max" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("radio", { name: "Ultracode" })).not.toBeInTheDocument();
});

it("lists a picked Ultracode with the levels, and a level pick turns it off", async () => {
  await using screen = await render(
    <ClaudeColumn
      initial={[
        { id: "effort", value: "xhigh" },
        { id: "ultracode", value: true },
      ]}
    />,
    { router: false }, // no routes involved
  );
  const ultracode = screen.getByRole("radio", { name: "Ultracode" });
  await expect.element(ultracode).toHaveAttribute("aria-checked", "true");
  await expect
    .element(screen.getByRole("radio", { name: "Extra High" }))
    .toHaveAttribute("aria-checked", "false");

  // The default level's name carries its "Default" mark.
  await userEvent.click(screen.getByRole("radio", { name: /^High/ }));
  const status = screen.getByRole("status");
  await expect
    .element(status)
    .toHaveTextContent('[{"id":"effort","value":"high"},{"id":"ultracode","value":false}]');
  await expect.element(ultracode).not.toBeInTheDocument();
});
