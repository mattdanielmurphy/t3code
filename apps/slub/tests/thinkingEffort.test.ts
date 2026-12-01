import { expect, it } from "vite-plus/test";
import {
  AUTO_EFFORT,
  AUTO_EFFORT_MARKER,
  effortLockLayer,
  effortOptionValue,
  isAutoRun,
  modelEffortChoicesFor,
  resolveAutoEffort,
  resolveSendSelection,
  scoreAutoEffort,
  threadSelectionAfterSend,
  withEffortMode,
} from "../thinkingEffort.ts";

const claude = (effort?: string, extra: Array<{ id: string; value: string | boolean }> = []) => ({
  instanceId: "claudeAgent",
  model: "claude-opus-5-5",
  options: [...(effort ? [{ id: "effort", value: effort }] : []), ...extra],
});
const codex = (effort?: string) => ({
  instanceId: "codex",
  model: "gpt-5.5",
  options: effort ? [{ id: "reasoningEffort", value: effort }] : [],
});

const tier = (text: string, priorTurns = 3) => scoreAutoEffort({ text, priorTurns }).tier;

it("scores short follow-ups low, but never a first prompt", () => {
  expect(tier("ok do it")).toBe("low");
  expect(tier("ok do it", 0)).toBe("normal");
  expect(tier("need to be completed? for real?", 0)).toBe("low");
});

it("keeps ordinary prompts at the normal tier", () => {
  expect(tier("Rename the Save button to Apply and update the test that mentions it.")).toBe(
    "normal",
  );
});

it("scores code, stack traces, long prompts and heavy words high", () => {
  expect(tier("fix this\n```ts\nconst a = 1;\n```")).toBe("high");
  expect(tier("it crashed\n  at render (app.js:10:5)\n  at main (app.js:2:1)")).toBe("high");
  expect(tier("x ".repeat(700))).toBe("high");
  expect(tier("Please debug and investigate why the sync fails")).toBe("high");
  expect(tier("Why is this slow?")).toBe("normal");
});

it("scores a list of several asks high even when it is not long", () => {
  const ideas =
    "ideas:\n- fix the dark mode line\n- make the sync musical\n- add a quick sync jingle";
  expect(tier(ideas, 0)).toBe("high");
  expect(tier("two things:\n- rename it\n- push", 0)).toBe("normal");
});

it("sends explicit think-hard requests to the top tier", () => {
  expect(tier("ultrathink about the cache")).toBe("top");
  expect(tier("please think harder here", 0)).toBe("top");
});

it("maps tiers to each driver's levels and clamps to the levels a model offers", () => {
  const input = { text: "ultrathink", priorTurns: 2 };
  expect(resolveAutoEffort({ driver: "claudeAgent", ...input })?.level).toBe("xhigh");
  expect(resolveAutoEffort({ driver: "codex", ...input })?.level).toBe("xhigh");
  expect(
    resolveAutoEffort({ driver: "codex", ...input, available: ["low", "medium", "high"] })?.level,
  ).toBe("high");
  expect(resolveAutoEffort({ driver: "cursor", ...input })).toBeNull();
});

it("resolves an Auto send to a level and marks the run, leaving the thread on Auto", () => {
  const sent = claude(AUTO_EFFORT);
  const result = resolveSendSelection({
    driver: "claudeAgent",
    sent,
    thread: claude(AUTO_EFFORT),
    text: "Why does this fail? Please debug it",
    priorTurns: 2,
  });
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("high");
  expect(isAutoRun(result.selection)).toBe(true);
  expect(effortOptionValue(result.threadSelection, "claudeAgent")).toBe(AUTO_EFFORT);
  expect(result.selection.options?.some((o) => o.id === AUTO_EFFORT_MARKER)).toBe(true);
});

it("leaves a manual pick unchanged on the run and on the thread's mode", () => {
  const result = resolveSendSelection({
    driver: "claudeAgent",
    sent: claude("low"),
    thread: claude(AUTO_EFFORT),
    text: "anything at all",
    priorTurns: 2,
  });
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("low");
  expect(isAutoRun(result.selection)).toBe(false);
  // One-shot: the thread keeps Auto, so the next prompt returns to it.
  expect(effortOptionValue(result.threadSelection, "claudeAgent")).toBe(AUTO_EFFORT);
});

it("keeps a locked thread's level after a one-shot pick", () => {
  const result = resolveSendSelection({
    driver: "codex",
    sent: codex("low"),
    thread: codex("high"),
    text: "x",
    priorTurns: 1,
  });
  expect(effortOptionValue(result.selection, "codex")).toBe("low");
  expect(effortOptionValue(result.threadSelection, "codex")).toBe("high");
});

it("lets a model change carry the thread's effort mode and an instance change replace it", () => {
  const sameInstance = { ...claude("high"), model: "claude-sonnet-5-5" };
  expect(
    effortOptionValue(
      threadSelectionAfterSend(sameInstance, claude(AUTO_EFFORT), "claudeAgent"),
      "claudeAgent",
    ),
  ).toBe(AUTO_EFFORT);
  const other = {
    instanceId: "claudeAgent-2",
    model: "m",
    options: [{ id: "effort", value: "low" }],
  };
  expect(threadSelectionAfterSend(other, claude(AUTO_EFFORT), "claudeAgent")).toBe(other);
});

it("leaves other providers untouched", () => {
  const sent = { instanceId: "cursor", model: "m", options: [{ id: "effort", value: "high" }] };
  const result = resolveSendSelection({
    driver: "cursor",
    sent,
    thread: { instanceId: "cursor", model: "m", options: [{ id: "effort", value: "low" }] },
    text: "x",
    priorTurns: 3,
  });
  expect(result.selection).toBe(sent);
  expect(result.threadSelection).toBe(sent);
});

it("names the layer that holds a lock and treats Auto as unlocked", () => {
  const args = { driver: "claudeAgent" };
  expect(
    effortLockLayer({ ...args, thread: claude("high"), project: claude("high"), global: null }),
  ).toEqual({ layer: "project", level: "high" });
  expect(
    effortLockLayer({ ...args, thread: claude("high"), project: null, global: claude("high") }),
  ).toEqual({ layer: "global", level: "high" });
  expect(
    effortLockLayer({ ...args, thread: claude("low"), project: claude("high"), global: null }),
  ).toEqual({ layer: "thread", level: "low" });
  expect(
    effortLockLayer({
      ...args,
      thread: claude(AUTO_EFFORT),
      project: claude("high"),
      global: null,
    }),
  ).toBeNull();
});

it("locks and unlocks by rewriting the effort option", () => {
  const locked = withEffortMode(claude(AUTO_EFFORT), "claudeAgent", "medium");
  expect(effortOptionValue(locked, "claudeAgent")).toBe("medium");
  expect(effortOptionValue(withEffortMode(locked, "claudeAgent", AUTO_EFFORT), "claudeAgent")).toBe(
    AUTO_EFFORT,
  );
});

import {
  autoEffortOf,
  autoEffortSwitch,
  withAutoEffort,
  withAutoLevel,
} from "../thinkingEffort.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

it("treats a thread with no effort as Auto", () => {
  const result = resolveSendSelection({
    driver: "codex",
    sent: codex(),
    thread: codex(),
    text: "ultrathink",
    priorTurns: 1,
  });
  expect(effortOptionValue(result.selection, "codex")).toBe("xhigh");
  expect(isAutoRun(result.selection)).toBe(true);
});

it("hides effort changes Auto made but keeps model changes and manual changes", () => {
  const autoHigh = withAutoLevel(claude(AUTO_EFFORT), "claudeAgent", "high");
  const autoLow = withAutoLevel(claude(AUTO_EFFORT), "claudeAgent", "low");
  expect(autoEffortSwitch(autoHigh, autoLow, same)).toEqual({ autoEffort: "low" });
  const otherModel = { ...autoLow, model: "claude-sonnet-5-5" };
  expect(autoEffortSwitch(autoHigh, otherModel, same).modelSwitch?.to.model).toBe(
    "claude-sonnet-5-5",
  );
  expect(autoEffortSwitch(claude("high"), claude("low"), same).modelSwitch).toBeDefined();
  expect(autoEffortSwitch(claude("high"), claude("high"), same)).toEqual({});
  const shown = autoEffortSwitch(autoHigh, { ...claude("low") }, same).modelSwitch;
  expect(shown?.from.options?.some((o) => o.id === AUTO_EFFORT_MARKER)).toBe(false);
});

it("records the Auto level for a run that starts behind a handoff row", () => {
  expect(autoEffortOf(withAutoLevel(claude(AUTO_EFFORT), "claudeAgent", "low"))).toEqual({
    autoEffort: "low",
  });
  expect(autoEffortOf(claude("high"))).toEqual({});
});

it("offers Auto as the first, selected effort choice without touching other models", () => {
  const caps = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Effort",
        type: "select" as const,
        options: [
          { id: "low", label: "Low" },
          { id: "high", label: "High", isDefault: true },
        ],
        currentValue: "high",
      },
    ],
  };
  const withAuto = withAutoEffort(caps, "claudeAgent");
  const descriptor = withAuto?.optionDescriptors?.[0];
  expect(descriptor?.type === "select" && descriptor.options.map((o) => o.id)).toEqual([
    "auto",
    "low",
    "high",
  ]);
  // Auto is selected, but the model's own default keeps its flag: it is Auto's normal level.
  expect(descriptor?.type === "select" && descriptor.options.filter((o) => o.isDefault)).toEqual([
    { id: "high", label: "High", isDefault: true },
  ]);
  expect(descriptor?.type === "select" && descriptor.currentValue).toBe("auto");
  expect(withAutoEffort(caps, "cursor")).toBe(caps);
  expect(withAutoEffort(withAuto, "claudeAgent")).toBe(withAuto);
  expect(withAutoEffort({ optionDescriptors: [] }, "claudeAgent")?.optionDescriptors).toEqual([]);
});

const catalogModel = (slug: string, defaultLevel: string, levels: ReadonlyArray<string>) => ({
  slug,
  capabilities: {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select" as const,
        options: [
          { id: "auto", label: "Auto" },
          ...levels.map((id) => ({
            id,
            label: id,
            ...(id === defaultLevel ? { isDefault: true } : {}),
          })),
        ],
        currentValue: "auto",
      },
    ],
  },
});

const ordinary = "Please add a small helper that formats the date in the header of this page.";

it("resolves an ordinary prompt to the model's own default level, not a fixed medium", () => {
  const models = [
    catalogModel("sonnet-high", "high", ["low", "medium", "high", "xhigh"]),
    catalogModel("opus-medium", "medium", ["low", "medium", "high", "xhigh"]),
  ];
  const send = (model: string) =>
    resolveSendSelection({
      driver: "claudeAgent",
      sent: { instanceId: "claudeAgent", model, options: [{ id: "effort", value: AUTO_EFFORT }] },
      thread: claude(AUTO_EFFORT),
      text: ordinary,
      priorTurns: 2,
      choices: modelEffortChoicesFor(models, model, "claudeAgent"),
    });
  expect(effortOptionValue(send("sonnet-high").selection, "claudeAgent")).toBe("high");
  expect(effortOptionValue(send("opus-medium").selection, "claudeAgent")).toBe("medium");
});

it("falls back to high for Claude and medium for Codex when the catalog names no level", () => {
  const none = modelEffortChoicesFor(undefined, "unknown", "claudeAgent");
  expect(
    resolveAutoEffort({ driver: "claudeAgent", text: ordinary, priorTurns: 2, ...none })?.level,
  ).toBe("high");
  expect(
    resolveAutoEffort({ driver: "codex", text: ordinary, priorTurns: 2, ...none })?.level,
  ).toBe("medium");
  // Claude's "default" choice sends no effort, so it is not a concrete level.
  const reported = {
    slug: "m",
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select" as const,
          options: [
            { id: "default", label: "Default", isDefault: true },
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  };
  const choices = modelEffortChoicesFor([reported], "m", "claudeAgent");
  expect(choices).toEqual({ available: ["low", "high"] });
  expect(
    resolveAutoEffort({ driver: "claudeAgent", text: ordinary, priorTurns: 2, ...choices })?.level,
  ).toBe("high");
});

it("clamps to the levels a model offers and never lands a heavy tier below the default", () => {
  const heavy = "Why does this fail? Please debug it";
  const lowOnly = { available: ["low", "medium"], defaultLevel: "medium" };
  expect(
    resolveAutoEffort({ driver: "codex", text: heavy, priorTurns: 2, ...lowOnly })?.level,
  ).toBe("medium");
  const xhighDefault = { available: ["low", "high", "xhigh"], defaultLevel: "xhigh" };
  expect(
    resolveAutoEffort({ driver: "codex", text: heavy, priorTurns: 2, ...xhighDefault })?.level,
  ).toBe("xhigh");
  expect(
    resolveAutoEffort({ driver: "codex", text: "ok do it", priorTurns: 2, ...xhighDefault })?.level,
  ).toBe("low");
});
