import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../web/test/render";
import { deriveProviderInstanceEntries } from "../../web/src/providerInstances";
import { ProviderModelPicker } from "../../web/src/components/chat/ProviderModelPicker";

const store = vi.hoisted(() => ({
  value: { defaultModelSelection: null as unknown },
  patches: [] as unknown[],
  listeners: new Set<() => void>(),
}));

vi.mock(import("~/hooks/useSettings"), async (original) => {
  const actual = await original();
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    store.listeners.add(listener);
    return () => void store.listeners.delete(listener);
  };
  return {
    ...actual,
    useEnvironmentSettings: ((_: unknown, selector: (settings: typeof store.value) => unknown) =>
      selector(useSyncExternalStore(subscribe, () => store.value))) as never,
    useUpdateEnvironmentSettings: () => (patch: Record<string, unknown>) => {
      store.patches.push(patch);
      store.value = { ...store.value, ...patch } as typeof store.value;
      for (const listener of store.listeners) listener();
    },
  };
});

const instanceId = ProviderInstanceId.make("codex");
const entries = deriveProviderInstanceEntries([
  {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  },
]);
const optionsFor = (count: number) =>
  new Map([
    [
      instanceId,
      Array.from({ length: count }, (_, index) => ({
        slug: `model-${index + 1}`,
        name: `Model ${index + 1}`,
      })),
    ],
  ]);

function Picker(props: { count: number }) {
  const [model, setModel] = useState("model-1");
  return (
    <ProviderModelPicker
      environmentId={EnvironmentId.make("env-1")}
      activeInstanceId={instanceId}
      model={model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={optionsFor(props.count)}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={(_, selected) => setModel(selected)}
      effortColumn={<div data-effort-row>Low</div>}
    />
  );
}

// Layout height: the popup's open animation scales it, which getBoundingClientRect would include.
const pickerHeight = () =>
  document.querySelector<HTMLElement>("[data-model-picker-content]")!.offsetHeight;

it("sets the default model from a row, marks it, and saves it as the server setting", async () => {
  await using screen = await render(<Picker count={3} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  expect(document.querySelector("[data-slub-default-model-tag]")).toBeNull();

  const row = page.getByRole("option", { name: /Model 2/ });
  await userEvent.hover(row.element());
  const set = row.element().querySelector<HTMLElement>("[data-slub-set-default]")!;
  expect(set.textContent).toBe("Set default");
  await userEvent.click(set);

  expect(store.patches).toEqual([{ defaultModelSelection: { instanceId, model: "model-2" } }]);
  await vi.waitFor(() => {
    const tag = row.element().querySelector("[data-slub-default-model-tag]");
    expect(tag?.textContent).toBe("Default");
  });
  // The marked row offers no second Set default, and the picker stays on the model it had.
  expect(row.element().querySelector("[data-slub-set-default]")).toBeNull();
  expect(
    page
      .getByRole("option", { name: /Model 1/ })
      .element()
      .querySelector("[data-slub-default-model-tag]"),
  ).toBeNull();
});

it("reaches Set default with the keyboard without picking the row", async () => {
  await using screen = await render(<Picker count={3} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByPlaceholder("Search models...")).toHaveFocus();
  const before = store.patches.length;
  const set = page
    .getByRole("option", { name: /Model 3/ })
    .element()
    .querySelector<HTMLElement>("[data-slub-set-default]")!;
  set.focus();
  await userEvent.keyboard("{Enter}");
  expect(store.patches.length).toBe(before + 1);
  expect(store.patches.at(-1)).toEqual({
    defaultModelSelection: { instanceId, model: "model-3" },
  });
  await expect.element(page.getByRole("option", { name: /Model 3/ })).toBeInTheDocument();
});

it("sizes the docked picker to its list, up to the maximum, then scrolls", async () => {
  await page.viewport(1000, 900);
  let few: number;
  {
    await using screen = await render(<Picker count={2} />);
    await screen.getByRole("button", { name: "Choose model" }).click();
    few = pickerHeight();
    await userEvent.keyboard("{Escape}");
  }
  await using screen = await render(<Picker count={40} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  const many = pickerHeight();
  // Two models sit at the floor, far under the 346 px maximum a long list reaches.
  expect(few).toBeGreaterThanOrEqual(224);
  expect(few).toBeLessThan(260);
  expect(many).toBeGreaterThan(few);
  expect(many).toBeLessThanOrEqual(346.5);
});
