import { describe, expect, it } from "vite-plus/test";
import {
  AUTO_EFFORT,
  AUTO_EFFORT_MARKER,
  effortLockState,
  effortOptionValue,
  isAutoRun,
  modelEffortChoicesFor,
  clampLevel,
  resolveAutoEffort,
  resolveSendSelection,
  scoreAutoEffort,
  threadSelectionAfterSend,
  withEffortMode,
  AUTO_EFFORT_OPTION_ID,
  escalateForDiagnostics,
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

const tier = (text: string) => scoreAutoEffort({ text }).tier;

it.each(["low", "normal"] as const)(
  "uses Sonnet for an Auto Opus side chat at %s, preserving the thread's Opus selection",
  (tier) => {
    const sent = claude("auto");
    const result = resolveSendSelection({
      driver: "claudeAgent",
      sent,
      thread: sent,
      text: "help",
      tier,
      reason: "A small ask",
      sideChat: true,
    });
    expect(result.selection.model).toBe("claude-sonnet-5-5");
    expect(result.selection.options).toContainEqual({
      id: "effortAutoReason",
      value: `Sonnet · ${tier}: A small ask`,
    });
    expect(result.threadSelection).toEqual(sent);
  },
);

it.each(["high", "top"] as const)("keeps Opus for a %s side chat", (tier) => {
  const sent = claude("auto");
  expect(
    resolveSendSelection({
      driver: "claudeAgent",
      sent,
      thread: sent,
      text: "help",
      tier,
      sideChat: true,
    }).selection.model,
  ).toBe(sent.model);
});

it("does not switch regular threads, manually selected effort, or another provider", () => {
  for (const [driver, sent, sideChat] of [
    ["claudeAgent", claude("auto"), false],
    ["claudeAgent", withEffortPick(claude(), "claudeAgent", "low"), true],
    ["codex", codex("auto"), true],
  ] as const) {
    expect(
      resolveSendSelection({ driver, sent, thread: sent, text: "help", tier: "low", sideChat })
        .selection.model,
    ).toBe(sent.model);
  }
});

it("never picks low from text rules: short follow-ups and quick questions stay normal", () => {
  expect(tier("ok do it")).toBe("normal");
  expect(tier("need to be completed? for real?")).toBe("normal");
  expect(tier("thanks")).toBe("normal");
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
  expect(tier(ideas)).toBe("high");
  expect(tier("two things:\n- rename it\n- push")).toBe("normal");
});

it("sends explicit think-hard requests to the top tier", () => {
  expect(tier("ultrathink about the cache")).toBe("top");
  expect(tier("please think harder here")).toBe("top");
});

it("maps tiers to each driver's levels and clamps to the levels a model offers", () => {
  const input = { text: "ultrathink" };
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
  });
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("high");
  expect(isAutoRun(result.selection)).toBe(true);
  expect(effortOptionValue(result.threadSelection, "claudeAgent")).toBe(AUTO_EFFORT);
  expect(result.selection.options?.some((o) => o.id === AUTO_EFFORT_MARKER)).toBe(true);
});

const pick = (
  selection: ReturnType<typeof claude> | ReturnType<typeof codex>,
  driver: string,
  level: string,
) => withEffortPick(selection, driver, level);
const locked = (
  selection: ReturnType<typeof claude> | ReturnType<typeof codex>,
  driver: string,
  level: string,
) => withThreadLock(selection, driver, level);

it("runs a one-message pick at its level and leaves the thread on Auto", () => {
  const result = resolveSendSelection({
    driver: "claudeAgent",
    sent: pick(claude(), "claudeAgent", "low"),
    thread: claude(AUTO_EFFORT),
    text: "anything at all",
  });
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("low");
  expect(isAutoRun(result.selection)).toBe(false);
  expect(result.selection.options?.some((o) => o.id === EFFORT_PICK_MARKER)).toBe(false);
  // One-shot: the thread keeps Auto, so the next prompt returns to it.
  expect(result.threadSelection.options).toEqual([{ id: "effort", value: AUTO_EFFORT }]);
});

it("treats a level with no pick marker as stale, so Auto picks", () => {
  const result = resolveSendSelection({
    driver: "claudeAgent",
    sent: claude("low"),
    thread: claude("low"),
    text: "Why does this fail? Please debug it",
  });
  expect(isAutoRun(result.selection)).toBe(true);
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("high");
  expect(effortOptionValue(result.threadSelection, "claudeAgent")).toBe(AUTO_EFFORT);
});

it("keeps a locked thread's lock after a one-shot pick", () => {
  const result = resolveSendSelection({
    driver: "codex",
    sent: pick(codex(), "codex", "low"),
    thread: locked(codex(), "codex", "high"),
    text: "x",
  });
  expect(effortOptionValue(result.selection, "codex")).toBe("low");
  expect(threadLockLevel(result.threadSelection)).toBe("high");
});

it("runs at the thread lock, then the project lock, then Auto", () => {
  const base = { driver: "codex", text: "Why does this fail? Please debug it" } as const;
  const threadLocked = resolveSendSelection({
    ...base,
    sent: codex(),
    thread: locked(codex(), "codex", "low"),
    projectDefault: "xhigh",
  });
  expect(effortOptionValue(threadLocked.selection, "codex")).toBe("low");
  expect(isAutoRun(threadLocked.selection)).toBe(false);
  const projectLocked = resolveSendSelection({
    ...base,
    sent: codex("auto"),
    thread: codex("auto"),
    projectDefault: "medium",
  });
  expect(effortOptionValue(projectLocked.selection, "codex")).toBe("medium");
  expect(threadLockLevel(projectLocked.threadSelection)).toBeNull();
  // A one-time Auto pick beats a project lock.
  const autoPick = resolveSendSelection({
    ...base,
    sent: pick(codex(), "codex", AUTO_EFFORT),
    thread: codex("auto"),
    projectDefault: "medium",
  });
  expect(isAutoRun(autoPick.selection)).toBe(true);
  expect(
    autoPicksSend({ driver: "codex", sent: codex(), thread: codex(), projectDefault: "medium" }),
  ).toBe(false);
  expect(autoPicksSend({ driver: "codex", sent: codex("high"), thread: codex("high") })).toBe(true);
});

it("clamps a lock to the nearest level the model offers", () => {
  const result = resolveSendSelection({
    driver: "codex",
    sent: codex(),
    thread: locked(codex(), "codex", "xhigh"),
    text: "x",
    choices: { available: ["low", "medium", "high"], defaultLevel: "medium" },
  });
  expect(effortOptionValue(result.selection, "codex")).toBe("high");
});

it("carries the thread's lock across a model or instance change, never the sent level", () => {
  const sameInstance = { ...pick(claude(), "claudeAgent", "high"), model: "claude-sonnet-5-5" };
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
  expect(threadSelectionAfterSend(other, claude(AUTO_EFFORT), "claudeAgent").options).toEqual([
    { id: "effort", value: AUTO_EFFORT },
  ]);
  expect(
    threadLockLevel(
      threadSelectionAfterSend(other, locked(claude(), "claudeAgent", "max"), "claudeAgent"),
    ),
  ).toBe("max");
});

it("leaves other providers untouched", () => {
  const sent = { instanceId: "cursor", model: "m", options: [{ id: "effort", value: "high" }] };
  const result = resolveSendSelection({
    driver: "cursor",
    sent,
    thread: { instanceId: "cursor", model: "m", options: [{ id: "effort", value: "low" }] },
    text: "x",
  });
  expect(result.selection).toBe(sent);
  expect(result.threadSelection).toBe(sent);
});

it("names the layer that holds a lock: the thread beats the project", () => {
  expect(effortLockState({ thread: claude("high"), projectDefault: null })).toBeNull();
  expect(
    effortLockState({ thread: locked(claude(), "claudeAgent", "low"), projectDefault: "high" }),
  ).toEqual({ layer: "thread", level: "low" });
  expect(effortLockState({ thread: claude(AUTO_EFFORT), projectDefault: "high" })).toEqual({
    layer: "project",
    level: "high",
  });
});

it("preserves existing project locks and lets the new default explicitly select Auto or inherit", () => {
  const legacy = { slubEffortProjectLocks: { p: "auto", q: "high" } };
  expect(projectDefaultLevel(legacy, "p")).toBeNull();
  expect(projectDefaultLevel(legacy, "q")).toBe("high");
  expect(projectDefaultLevel({ ...legacy, slubEffortProjectDefaults: { p: "auto" } }, "p")).toBe(
    AUTO_EFFORT,
  );
  expect(projectDefaultLevel({ ...legacy, slubEffortProjectDefaults: { q: "" } }, "q")).toBeNull();
  expect(projectDefaultLevel(undefined, "q")).toBeNull();
});

it.each([
  { threadDefault: null, projectDefault: null, appDefault: "high", mode: "high" },
  { threadDefault: null, projectDefault: "medium", appDefault: "high", mode: "medium" },
  { threadDefault: "low", projectDefault: "medium", appDefault: "high", mode: "low" },
  { threadDefault: AUTO_EFFORT, projectDefault: "high", appDefault: "high", mode: AUTO_EFFORT },
  { threadDefault: null, projectDefault: AUTO_EFFORT, appDefault: "high", mode: AUTO_EFFORT },
])("resolves $threadDefault / $projectDefault / $appDefault to $mode", (settings) => {
  const thread = withThreadLock(codex(), "codex", settings.threadDefault);
  const input = { ...settings, driver: "codex", sent: codex(), thread };
  expect(sendEffortMode(input)).toBe(settings.mode);
  expect(autoPicksSend(input)).toBe(settings.mode === AUTO_EFFORT);
});

it("reads old thread locks and preserves an explicit Auto default under a one-shot draft pick", () => {
  const driver = "codex";
  const legacy = {
    ...codex(),
    options: [
      { id: "reasoningEffort", value: "high" },
      { id: EFFORT_LOCK_MARKER, value: true },
    ],
  };
  expect(threadLockLevel(legacy)).toBe("high");
  const draft = withEffortPick(withThreadLock(codex(), driver, AUTO_EFFORT), driver, "low");
  const thread = threadModeOf(draft, driver);
  expect(threadLockLevel(thread)).toBe(AUTO_EFFORT);
  expect(isEffortPick(thread)).toBe(false);
  expect(sendEffortMode({ driver, sent: draft, thread, appDefault: "high" })).toBe("low");
  expect(
    threadLockLevel(threadModeAfterSet(withThreadUnlock(thread, driver), thread, driver)),
  ).toBeNull();
});

it.each([
  ["gpt-6.2-sol", "low", "medium", undefined, "medium"],
  ["gpt-6.2-sol", "low", "low", undefined, "medium"],
  ["gpt-6.2-sol", "normal", "low", undefined, "medium"],
  ["gpt-6.1-sol", "normal", "medium", undefined, "medium"],
  ["gpt-6.2-sol", undefined, "medium", undefined, "medium"],
  ["gpt-6.2-sol", "high", "low", undefined, "high"],
  ["gpt-6.2-sol", "top", "high", undefined, "xhigh"],
  ["gpt-6.2-sol", "low", "medium", "medium", "medium"],
  ["gpt-6.2-sol", "normal", "low", "low", "low"],
  ["gpt-6.1-terra", "normal", "medium", undefined, "medium"],
] as const)(
  "%s at Auto tier %s with catalog default %s and app default %s resolves to %s",
  (model, tier, defaultLevel, appDefault, level) => {
    const sent = { ...codex(), model };
    const result = resolveSendSelection({
      driver: "codex",
      sent,
      thread: sent,
      text: "Help",
      tier,
      appDefault,
      choices: { available: ["low", "medium", "high", "xhigh", "max"], defaultLevel },
    });
    expect(effortOptionValue(result.selection, "codex")).toBe(level);
    expect(isAutoRun(result.selection)).toBe(appDefault === undefined);
  },
);

it("lets only a marked lock lock a thread; runs, picks and agents keep its mode", () => {
  const driver = "claudeAgent";
  // A run's resolved level written onto an Auto thread stays Auto.
  const run = withAutoLevel(claude(AUTO_EFFORT), driver, "low", "small");
  expect(threadModeAfterSet(run, claude(AUTO_EFFORT), driver).options).toEqual([
    { id: "effort", value: AUTO_EFFORT },
  ]);
  // The same write onto a locked thread keeps the lock.
  expect(threadLockLevel(threadModeAfterSet(run, locked(claude(), driver, "high"), driver))).toBe(
    "high",
  );
  // A plain level or a pick never locks.
  expect(threadLockLevel(threadModeAfterSet(claude("max"), claude(), driver))).toBeNull();
  // An agent's launch effort locks the thread it makes, through every later thread write.
  expect(threadLockLevel(threadModeOf(agentThreadLock(claude("max"), driver), driver))).toBe("max");
  expect(
    threadLockLevel(
      threadModeAfterSet(claude("high"), agentThreadLock(claude("max"), driver), driver),
    ),
  ).toBe("max");
  expect(threadLockLevel(agentThreadLock(claude(AUTO_EFFORT), driver))).toBe(AUTO_EFFORT);
  expect(threadLockLevel(agentThreadLock(claude(), driver))).toBeNull();
  // A person's lock and unlock.
  expect(
    threadLockLevel(threadModeAfterSet(locked(claude(), driver, "low"), claude(), driver)),
  ).toBe("low");
  expect(
    threadModeAfterSet(withThreadUnlock(claude(), driver), locked(claude(), driver, "low"), driver)
      .options,
  ).toEqual([{ id: "effort", value: AUTO_EFFORT }]);
  // A new thread keeps only a marked lock.
  expect(threadModeOf(claude("medium"), driver).options).toEqual([
    { id: "effort", value: AUTO_EFFORT },
  ]);
  expect(threadModeOf(locked(claude(), driver, "medium"), driver)).toEqual(
    locked(claude(), driver, "medium"),
  );
  // Other drivers only lose the markers.
  const cursor = { instanceId: "cursor", model: "m", options: [{ id: "effortLock", value: true }] };
  expect(threadModeOf(cursor, "cursor").options).toEqual([]);
});

it("locks a delegated child at the effort the agent asked for", () => {
  const driver = "codex";
  expect(
    threadLockLevel(requestedEffortLock(codex("high"), driver, [{ id: "reasoningEffort" }])),
  ).toBe("high");
  expect(threadLockLevel(requestedEffortLock(codex("high"), driver, [{ id: "fastMode" }]))).toBe(
    null,
  );
  expect(threadLockLevel(requestedEffortLock(codex("high"), driver, undefined))).toBeNull();
});

it("runs every send in a thread an agent launched at its level, not Auto", () => {
  const driver = "claudeAgent";
  const thread = threadModeOf(agentThreadLock(claude("high"), driver), driver);
  expect(autoPicksSend({ driver, sent: claude(), thread })).toBe(false);
  expect(sendEffortMode({ driver, sent: claude(), thread })).toBe("high");
});

it("puts the pick and lock markers back on options rebuilt from descriptors", () => {
  const built = [{ id: "effort", value: "high" }];
  expect(
    keepEffortMarkers(built, [
      { id: "effort", value: "high" },
      { id: EFFORT_PICK_MARKER, value: true },
    ]),
  ).toEqual([...built, { id: EFFORT_PICK_MARKER, value: true }]);
  expect(keepEffortMarkers(built, [{ id: "effort", value: "high" }])).toBe(built);
});

it("locks and unlocks by rewriting the effort option", () => {
  const lockedMode = withEffortMode(claude(AUTO_EFFORT), "claudeAgent", "medium");
  expect(effortOptionValue(lockedMode, "claudeAgent")).toBe("medium");
  expect(
    effortOptionValue(withEffortMode(lockedMode, "claudeAgent", AUTO_EFFORT), "claudeAgent"),
  ).toBe(AUTO_EFFORT);
});

import {
  EFFORT_PICK_MARKER,
  agentThreadLock,
  autoPicksSend,
  isEffortPick,
  keepEffortMarkers,
  requestedEffortLock,
  sendEffortMode,
  projectDefaultLevel,
  EFFORT_LOCK_MARKER,
  threadLockLevel,
  threadModeAfterSet,
  threadModeOf,
  withEffortPick,
  withThreadLock,
  withThreadUnlock,
} from "../thinkingEffort.ts";

import {
  AUTO_EFFORT_REASON,
  autoEffortOf,
  autoEffortSwitch,
  needsAutoEffort,
  withAutoEffort,
  withAutoLevel,
  withoutAutoMarker,
} from "../thinkingEffort.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

it("treats a thread with no effort as Auto", () => {
  const result = resolveSendSelection({
    driver: "codex",
    sent: codex(),
    thread: codex(),
    text: "ultrathink",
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
      choices: modelEffortChoicesFor(models, model, "claudeAgent"),
    });
  expect(effortOptionValue(send("sonnet-high").selection, "claudeAgent")).toBe("high");
  expect(effortOptionValue(send("opus-medium").selection, "claudeAgent")).toBe("medium");
});

it("falls back to high for Claude and medium for Codex when the catalog names no level", () => {
  const none = modelEffortChoicesFor(undefined, "unknown", "claudeAgent");
  expect(resolveAutoEffort({ driver: "claudeAgent", text: ordinary, ...none })?.level).toBe("high");
  expect(resolveAutoEffort({ driver: "codex", text: ordinary, ...none })?.level).toBe("medium");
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
  expect(resolveAutoEffort({ driver: "claudeAgent", text: ordinary, ...choices })?.level).toBe(
    "high",
  );
});

it("clamps to the levels a model offers and never lands a heavy tier below the default", () => {
  const heavy = "Why does this fail? Please debug it";
  const lowOnly = { available: ["low", "medium"], defaultLevel: "medium" };
  expect(resolveAutoEffort({ driver: "codex", text: heavy, ...lowOnly })?.level).toBe("medium");
  const xhighDefault = { available: ["low", "high", "xhigh"], defaultLevel: "xhigh" };
  expect(resolveAutoEffort({ driver: "codex", text: heavy, ...xhighDefault })?.level).toBe("xhigh");
  expect(
    resolveAutoEffort({ driver: "codex", text: "ok do it", tier: "low", ...xhighDefault })?.level,
  ).toBe("low");
  // Without the classifier's tier, a short follow-up stays at the model's default.
  expect(resolveAutoEffort({ driver: "codex", text: "ok do it", ...xhighDefault })?.level).toBe(
    "xhigh",
  );
});

it("uses the classifier's tier over the rules and records its reason on the run", () => {
  const result = resolveSendSelection({
    driver: "claudeAgent",
    sent: claude(AUTO_EFFORT),
    thread: claude(AUTO_EFFORT),
    text: "thanks!",
    tier: "low",
    reason: "plain thanks",
    choices: { available: ["low", "medium", "high", "xhigh"], defaultLevel: "high" },
  });
  expect(effortOptionValue(result.selection, "claudeAgent")).toBe("low");
  expect(autoEffortOf(result.selection)).toEqual({
    autoEffort: "low",
    autoEffortReason: "plain thanks",
  });
  // The reason, like the marker, never reaches the thread or a model-switch divider.
  expect(result.threadSelection.options?.some((o) => o.id === AUTO_EFFORT_REASON)).toBe(false);
  expect(withoutAutoMarker(result.selection).options).toEqual([{ id: "effort", value: "low" }]);
  const high = withAutoLevel(claude(AUTO_EFFORT), "claudeAgent", "high", "several build tasks");
  expect(autoEffortSwitch(high, result.selection, same)).toEqual({
    autoEffort: "low",
    autoEffortReason: "plain thanks",
  });
});

it("asks for an Auto tier only when Auto picks the level", () => {
  expect(needsAutoEffort("claudeAgent", claude(AUTO_EFFORT))).toBe(true);
  expect(needsAutoEffort("claudeAgent", claude())).toBe(true);
  expect(needsAutoEffort("claudeAgent", claude("high"))).toBe(false);
  expect(needsAutoEffort("cursor", { instanceId: "cursor", model: "m" })).toBe(false);
});

it("leaves levels above the user's effort cap out of the menu and clamps a stored pick of one", () => {
  // The server keeps a capped level as an option labelled "(capped to …)" (see capClaudeCatalogEffort).
  const capped = catalogModel("opus-capped", "high", ["low", "medium", "high", "xhigh", "max"]);
  const descriptor = capped.capabilities.optionDescriptors[0]!;
  const model = {
    ...capped,
    capabilities: {
      optionDescriptors: [
        {
          ...descriptor,
          options: descriptor.options.map((option) =>
            option.id === "max" ? { ...option, label: "Max (capped to Extra High)" } : option,
          ),
        },
      ],
    },
  };
  const choices = modelEffortChoicesFor([model], "opus-capped", "claudeAgent");
  expect(choices.available).toEqual(["low", "medium", "high", "xhigh"]);
  expect(clampLevel("max", choices.available)).toBe("xhigh");
  expect(clampLevel(AUTO_EFFORT, choices.available)).toBe(AUTO_EFFORT);
});

// Offline fixtures (no model calls): the safety net that replaced the blanket Sol floor.
const FAMILIES = [
  ["claudeAgent", "claude-opus-5-5", "effort"],
  ["codex", "gpt-6.2-sol", "reasoningEffort"],
  ["codex", "gpt-6.3-astra", "reasoningEffort"],
] as const;

describe.each(FAMILIES)("Auto safety net on %s %s", (driver, model) => {
  const run = (text: string, tier: "low" | "normal" | "high" | "top") => {
    const sent = {
      instanceId: driver,
      model,
      options: [{ id: AUTO_EFFORT_OPTION_ID[driver]!, value: AUTO_EFFORT }],
    };
    const result = resolveSendSelection({
      driver,
      sent,
      thread: sent,
      text,
      tier,
      choices: { available: ["low", "medium", "high", "xhigh"], defaultLevel: "medium" },
    });
    return effortOptionValue(result.selection, driver);
  };
  it("keeps simple prompts cheap, never xhigh", () => {
    expect(["low", "medium"]).toContain(run("rename the tab to Overview", "normal"));
    expect(run("thanks", "low")).not.toBe("xhigh");
  });
  it("lifts a real-system investigation to at least high, even if rated low or normal", () => {
    for (const tier of ["low", "normal"] as const) {
      expect(["high", "xhigh"]).toContain(run("why is my Mac using so much memory?", tier));
    }
    expect(run("figure out which process is eating RAM", "normal")).toBe("high");
  });
  it("makes a repeated real-system failure top (xhigh)", () => {
    expect(
      run("my Mac keeps freezing and the logs show a memory leak, find out why", "normal"),
    ).toBe("xhigh");
  });
  it("sends an explicit deep request to xhigh", () => {
    expect(run("think hard about this migration", "top")).toBe("xhigh");
  });
});

it("leaves ordinary debugging and non-system prompts to the classifier tier", () => {
  expect(escalateForDiagnostics("normal", "why is the button blue?")).toBe("normal");
  expect(escalateForDiagnostics("high", "debug the parser test")).toBe("high");
});
