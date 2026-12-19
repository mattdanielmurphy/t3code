import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  type DesignRound,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createModelCapabilities } from "@t3tools/shared/model";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { designRoundStorageKey } from "../../web/src/components/chat/designRoundSubmission";
import { removeLocalStorageItem } from "../../web/src/hooks/useLocalStorage";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  CLAUDE_PROVIDER,
  ENVIRONMENT_ID,
  assistantItem,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";

// Inert fixture: the socket is the only fake layer and nothing reaches a real agent.
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

beforeEach(() => appAtomRegistry.reset());

const SHOTS = `../../slub/tmp/composer-footer-room/${import.meta.env.VITE_SLUB_FOOTER_SHOTS ?? "after"}`;
const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const FABLE = "claude-fable-5-2";

const FABLE_PROVIDER = {
  ...CLAUDE_PROVIDER,
  models: [
    {
      slug: FABLE,
      name: "Claude Fable 5.2",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "effort",
            label: "Thinking",
            type: "select",
            currentValue: "high",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High", isDefault: true },
              { id: "xhigh", label: "Extra high" },
            ],
          },
        ],
      }),
    },
  ],
};

/**
 * The fullest footer the composer draws: Fable locked to xhigh for the thread, a cold 286k-token
 * context (the Compact chip), a Design Studio pick waiting to be sent (Submit answers) and typed
 * text (Settle and Save as draft beside Send).
 */
async function openFullFooter(name: string, width: number, answers = true) {
  const history = threadWithHistory(name, 1, {
    instanceId: CLAUDE,
    model: FABLE,
    options: [
      { id: "effort", value: "xhigh" },
      { id: "effortLock", value: true },
    ],
  });
  const option = (title: string) => ({
    title,
    description: title,
    page: { attachmentId: title, title, height: 120 },
  });
  const round: DesignRound = {
    title: "Layout options",
    steps: [
      {
        key: "Layout",
        question: "Layout",
        revision: "first",
        X: option("Clean"),
        Y: option("Bold"),
      },
      {
        key: "Colour",
        question: "Colour",
        revision: "first",
        X: option("Cool"),
        Y: option("Warm"),
      },
    ],
  };
  const { type: _type, ...item } = assistantItem(
    history.id,
    history.runs[0]!.id,
    round.title,
    1,
    "",
  );
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make(`provider-${name}`),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: history.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: `native-${name}`, strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 286_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  const thread = {
    ...history,
    providerThreads: [providerThread],
    items: [
      ...history.items.slice(0, 1),
      {
        ...item,
        type: "dynamic_tool" as const,
        toolName: "mcp__t3-code__design_round",
        input: {},
        output: {
          structuredContent: { htmlRender: { ...round.steps[0]!.X.page, designRound: round } },
          content: [],
        },
      },
    ],
  };
  const storageKey = designRoundStorageKey(ENVIRONMENT_ID, thread.id, round);
  removeLocalStorageItem(storageKey);
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [FABLE_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(width, 800);
  const app = await render(<AppRoot router={router} />, { router: false });
  const card = page.getByRole("region", { name: round.title });
  await expect.element(card).toBeVisible();
  if (answers) {
    await userEvent.click(card.getByRole("button", { name: "Pick X", exact: true }).first());
  }
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Go with the first one, and keep the spacing as it is");
  await expect.element(page.getByRole("button", { name: /^Save as draft/ })).toBeVisible();
  if (answers) {
    await expect.element(page.getByRole("switch", { name: /^Submit answers/ })).toBeVisible();
  }
  return {
    async [Symbol.asyncDispose]() {
      removeLocalStorageItem(storageKey);
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

const footer = () => document.querySelector<HTMLElement>('[data-chat-composer-footer="true"]')!;
const surface = () => document.querySelector<HTMLElement>('[data-chat-composer-surface="true"]')!;

/** Every control a person can press in the footer, with where it is drawn. */
function footerControls() {
  return [...footer().querySelectorAll<HTMLElement>('button, [role="switch"]')]
    .filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
    })
    .map((element) => ({
      name: element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "",
      box: element.getBoundingClientRect(),
      element,
    }));
}

async function shootBothThemes(name: string) {
  for (const theme of ["light", "dark"] as const) {
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    });
    // The theme follows the emulated system setting only for the first app of a run.
    await new Promise((resolve) => setTimeout(resolve, 150));
    document.documentElement.classList.toggle("dark", theme === "dark");
    await page.elementLocator(surface()).screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
  }
}

/** Nothing leaves the composer and no two controls share a pixel. */
function expectRoom(label: string) {
  const surfaceBox = surface().getBoundingClientRect();
  const controls = footerControls();
  for (const { name, box } of controls) {
    expect(box.left, `${name} starts inside the composer`).toBeGreaterThanOrEqual(surfaceBox.left);
    expect(box.right, `${name} ends inside the composer`).toBeLessThanOrEqual(surfaceBox.right);
  }
  for (const a of controls) {
    for (const b of controls) {
      if (a === b || a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const overlapX = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const overlapY = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      expect(overlapX > 0.5 && overlapY > 0.5, `${a.name} and ${b.name} overlap (${label})`).toBe(
        false,
      );
    }
  }
  return controls;
}

const box = (name: string | RegExp) =>
  page.getByRole("button", { name }).element().getBoundingClientRect();

it.each([1280, 860, 800])(
  "a full footer at %i px keeps its controls apart, with Send and Settle on the bottom row",
  async (width) => {
    await using _app = await openFullFooter(`footer-room-${width}`, width);
    const level = page.getByRole("button", { name: "Thinking level" });
    const model = page.getByRole("button", { name: "Claude Fable 5.2", exact: true });
    const mic = page.getByRole("button", { name: /^Start voice input/ });
    await expect.element(level).toBeVisible();
    await cdp().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await vi.waitFor(() => expect(model.element().querySelector(".rv-open")).toBeNull(), {
      timeout: 4000,
    });
    await Promise.all(
      model
        .element()
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished),
    );
    expectRoom(`${width} at rest`);
    const resting = {
      model: model.element().getBoundingClientRect(),
      level: level.element().getBoundingClientRect(),
      mic: mic.element().getBoundingClientRect(),
      send: box("Compact and send"),
      settle: box("Settle and save this as a note"),
    };
    // The whole fox and its padding, not a sliver of it.
    expect(resting.model.width).toBeGreaterThanOrEqual(28);
    // The mic stands clear of the model box.
    expect(resting.mic.left - resting.level.right).toBeGreaterThanOrEqual(4);
    const compact = box(/^Compact 286k tokens/);
    expect(compact.left).toBeGreaterThan(resting.mic.right);
    expect(compact.bottom).toBeLessThanOrEqual(resting.send.top);
    expect(resting.send.top).toBeGreaterThanOrEqual(resting.level.bottom);
    expect(Math.abs(resting.settle.top - resting.send.top)).toBeLessThanOrEqual(2);

    // Hovering shows the model's name without moving the other targets.
    await userEvent.hover(level);
    await vi.waitFor(() => expect(model.element().querySelector(".rv-open")).not.toBeNull());
    await Promise.all(
      model
        .element()
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished),
    );
    if (width === 1280 || width === 860) await shootBothThemes(`full-w${width}`);
    expectRoom(`${width} hovered`);
    const chip = level.element().closest("[data-slub-model-chip]")!.getBoundingClientRect();
    const effortLabel = level.element().querySelector("[data-composer-control-label]")!;
    expect(effortLabel.getBoundingClientRect().right).toBeLessThanOrEqual(chip.right - 6);
    // The name opens away from the level and the mic, which keep their place.
    expect(level.element().getBoundingClientRect().left).toBeCloseTo(resting.level.left, 0);
    expect(mic.element().getBoundingClientRect().left).toBeCloseTo(resting.mic.left, 0);
    expect(box("Compact and send").top).toBeCloseTo(resting.send.top, 0);

    // An open menu adds focus guards beside the level button; the box keeps its shape.
    await userEvent.click(level);
    await expect.element(page.getByRole("menuitemradio", { name: "xhigh" })).toBeVisible();
    expect(level.element().getBoundingClientRect().left).toBeCloseTo(resting.level.left, 0);
    expect(level.element().getBoundingClientRect().width).toBeCloseTo(resting.level.width, 0);
    await userEvent.keyboard("{Escape}");
  },
);

it("keeps one row at the usual width when no Design Studio answers wait", async () => {
  await using _app = await openFullFooter("footer-room-one-row", 1280, false);
  await expect.element(page.getByRole("button", { name: "Thinking level" })).toBeVisible();
  const controls = expectRoom("one row");
  const tops = controls.map(({ box }) => box.top + box.height / 2);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
});

it("keeps keyboard focus and action order as the pane narrows", async () => {
  await using _app = await openFullFooter("footer-room-keyboard", 860);
  const model = page.getByRole("button", { name: "Claude Fable 5.2", exact: true });
  const level = page.getByRole("button", { name: "Thinking level" });
  const mic = page.getByRole("button", { name: "Start voice input", exact: true });
  const compact = page.getByRole("button", { name: /^Compact 286k tokens/ });
  const settle = page.getByRole("button", { name: "Settle and save this as a note" });
  const answers = page.getByRole("switch", { name: /^Submit answers/ });
  const send = page.getByRole("button", { name: "Compact and send" });
  const save = page.getByRole("button", { name: "Save as draft" });

  (model.element() as HTMLElement).focus();
  await userEvent.tab();
  await expect.element(level).toHaveFocus();
  const form = surface().closest("form")!;
  form.style.maxWidth = "380px";
  expect(surface().getBoundingClientRect().width).toBeLessThanOrEqual(380);
  expectRoom("380px pane");
  await expect.element(level).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("menuitemradio", { name: "xhigh" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  // Composer-owned menus return focus to the editor when dismissed.
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  (level.element() as HTMLElement).focus();

  for (const control of [mic, compact, settle, answers, send, save]) {
    await userEvent.tab();
    await expect.element(control).toHaveFocus();
  }
  await userEvent.tab({ shift: true });
  await expect.element(send).toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(answers).toHaveFocus();
  await expect.element(answers).toBeChecked();
  await userEvent.keyboard(" ");
  await expect.element(answers).not.toBeChecked();
  await expect.element(answers).toHaveFocus();
});
