import { ProviderDriverKind, ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { ComposerEffortColumn } from "../../web/src/components/chat/ComposerModelEffort";
import { ProviderModelPicker } from "../../web/src/components/chat/ProviderModelPicker";
import { deriveProviderInstanceEntries } from "../../web/src/providerInstances";
import { render } from "../../web/test/render";
import { MODEL_ICON_ART, type SlubModelFamily } from "../modelIconArt";

const work = ProviderInstanceId.make("codex-work");
const personal = ProviderInstanceId.make("codex-personal");
const claude = ProviderInstanceId.make("claude");
const antigravity = ProviderInstanceId.make("antigravity");
const modelsByInstance = new Map([
  [
    work,
    [
      { slug: "test-codex-1", name: "GPT-6.3 Astra" },
      { slug: "test-codex-2", name: "GPT-6.2 Sol" },
      { slug: "test-codex-3", name: "GPT-6.1 Terra" },
      { slug: "test-codex-4", name: "GPT-6 Luna" },
    ],
  ],
  [personal, [{ slug: "test-codex-1", name: "GPT-6.3 Astra" }]],
  [
    claude,
    [
      { slug: "test-claude-1", name: "Claude Fable" },
      { slug: "test-claude-2", name: "Claude Opus" },
      { slug: "test-claude-3", name: "Claude Sonnet" },
      { slug: "test-claude-4", name: "Claude Haiku" },
    ],
  ],
  [antigravity, [{ slug: "test-neon", name: "Gemini Neon" }]],
]);
const neon = {
  ...modelsByInstance.get(antigravity)![0]!,
  isCustom: false,
  capabilities: createModelCapabilities({
    optionDescriptors: [
      {
        id: "thinking",
        label: "Thinking Level",
        type: "select",
        currentValue: "high",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
    ],
  }),
};
const entries = deriveProviderInstanceEntries(
  [
    { instanceId: work, driver: "codex", displayName: "Codex Work" },
    { instanceId: personal, driver: "codex", displayName: "Codex Personal" },
    { instanceId: claude, driver: "claudeAgent", displayName: "Claude" },
    { instanceId: antigravity, driver: "antigravity", displayName: "Antigravity" },
  ].map((provider) => ({
    ...provider,
    driver: ProviderDriverKind.make(provider.driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    auth: { status: "authenticated" as const },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  })),
);

vi.mock(import("~/hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentModelPreferences: () => ({
    favorites: [...modelsByInstance].flatMap(([provider, models]) =>
      provider === personal ? [] : models.map(({ slug }) => ({ provider, model: slug })),
    ),
    providerModelPreferences: {},
  }),
}));

function Picker(props: { onPick: (instanceId: ProviderInstanceId, slug: string) => void }) {
  const [selection, setSelection] = useState<ModelSelection>({
    instanceId: antigravity,
    model: neon.slug,
  });
  return (
    <main className="flex min-h-screen items-end justify-center bg-background pb-12">
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(instanceId, model) => {
          setSelection({ instanceId, model });
          props.onPick(instanceId, model);
        }}
        effortColumn={
          <ComposerEffortColumn
            traits={{
              provider: ProviderDriverKind.make("antigravity"),
              instanceId: antigravity,
              model: neon.slug,
              models: [neon],
              onModelOptionsChange: () => undefined,
            }}
          />
        }
      />
    </main>
  );
}

async function expectArt(name: RegExp, family: SlubModelFamily) {
  const option = page.getByRole("option", { name });
  await expect.element(option).toBeVisible();
  const art = option.element().querySelector(`svg[data-slub-model-family="${family}"]`);
  const drawing = MODEL_ICON_ART[family];
  expect(art?.getAttribute("viewBox")).toBe(drawing.viewBox);
  expect(art?.getAttribute("aria-hidden")).toBe("true");
  expect([...art!.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(
    drawing.shapes.flatMap((shape) => ("d" in shape ? [shape.d] : [])),
  );
  return option;
}

it("renders approved family art in Favorites, provider lists and search while keeping each account selectable", async () => {
  await page.viewport(1000, 800);
  const pick = vi.fn();
  await using screen = await render(<Picker onPick={pick} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect
    .element(page.getByRole("button", { name: "Favorites" }))
    .toHaveAttribute("aria-pressed", "true");
  const selected = page.getByRole("option", { name: /Neon/ });
  await expect.element(selected).toHaveAttribute("aria-selected", "true");
  const leadingIcon = selected
    .element()
    .querySelector('[data-slot="combobox-item-content"]')?.firstElementChild;
  expect(leadingIcon?.querySelector("svg")).not.toBeNull();
  expect(leadingIcon?.querySelector("[data-slub-model-family]")).toBeNull();
  const astra = await expectArt(/Astra.*Codex Work/, "astra");
  expect(getComputedStyle(selected.element()).backgroundColor).not.toBe(
    getComputedStyle(astra.element()).backgroundColor,
  );
  expect(astra.element().querySelector('[title="Codex Work"]')?.textContent).toBe("Codex Work");
  for (const [name, family] of [
    [/Sol/, "sol"],
    [/Terra/, "terra"],
    [/Luna/, "luna"],
    [/Fable/, "fable"],
    [/Opus/, "opus"],
    [/Sonnet/, "sonnet"],
    [/Haiku/, "haiku"],
  ] as const) {
    await expectArt(name, family);
  }

  await page.getByRole("button", { name: "Codex Personal" }).click();
  await expectArt(/Astra.*Codex Personal/, "astra");
  await expect
    .element(page.getByRole("option", { name: /Astra.*Codex Work/ }))
    .not.toBeInTheDocument();

  await page.getByPlaceholder("Search models...").fill("Astra");
  await expectArt(/Astra.*Codex Work/, "astra");
  const personalAstra = await expectArt(/Astra.*Codex Personal/, "astra");
  expect(personalAstra.element().querySelector('[title="Codex Personal"]')?.textContent).toBe(
    "Codex Personal",
  );
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(pick).toHaveBeenCalledExactlyOnceWith(personal, "test-codex-1");
  await expect.element(personalAstra).toHaveAttribute("aria-selected", "true");
});

it("shows graduated effort bars and keeps the existing keyboard navigation", async () => {
  await using screen = await render(<Picker onPick={vi.fn()} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  const group = page.getByRole("radiogroup", { name: "Thinking Level" });
  const high = group.getByRole("radio", { name: "High" });
  await expect.element(high).toBeChecked();
  for (const [index, label] of ["Low", "Medium", "High"].entries()) {
    const level = group.getByRole("radio", { name: label });
    expect(
      level.element().querySelectorAll('[data-composer-effort-glyph] rect[opacity="1"]'),
    ).toHaveLength(index + 1);
  }
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(high).toHaveFocus();
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(group.getByRole("radio", { name: "Medium" })).toHaveFocus();
});
