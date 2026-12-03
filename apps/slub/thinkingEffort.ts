import type { ModelCapabilities, ProviderOptionDescriptor } from "@t3tools/contracts";

// Auto thinking level for Claude and Codex plus the selection helpers around it. The tier is
// picked by a small fast model at send time (autoEffortClassifier.ts); the text rules below are
// only its fallback, and they can only raise the model's own default level, never lower it.

export const AUTO_EFFORT = "auto";
/** Set on a run's selection when its effort level came from Auto. */
export const AUTO_EFFORT_MARKER = "effortAuto";
/** Set next to the marker: the classifier's short reason for the level, for the message label. */
export const AUTO_EFFORT_REASON = "effortAutoReason";

type SelectionOption = { readonly id: string; readonly value: string | boolean };
type SelectionLike = {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<SelectionOption> | undefined;
};

/** The effort option id each Auto-capable driver uses. Other drivers never get Auto. */
export const AUTO_EFFORT_OPTION_ID: Readonly<Record<string, string>> = {
  claudeAgent: "effort",
  codex: "reasoningEffort",
};

export type AutoEffortTier = "low" | "normal" | "high" | "top";

/**
 * The one table to tweak: which level the low, high and top tiers map to, per driver. The
 * normal tier is not here: it is the model's own default level (see `modelEffortChoices`).
 */
export const AUTO_EFFORT_LEVELS: Readonly<
  Record<string, Readonly<Record<Exclude<AutoEffortTier, "normal">, string>>>
> = {
  claudeAgent: { low: "low", high: "high", top: "xhigh" },
  codex: { low: "low", high: "high", top: "xhigh" },
};

/** Normal when a model's catalog names no concrete default (Claude's "default" sends none). */
export const AUTO_EFFORT_NORMAL_FALLBACK: Readonly<Record<string, string>> = {
  claudeAgent: "high",
  codex: "medium",
};

/** Effort levels, lowest first; clamping and the tier floor use this order. */
const EFFORT_RANK = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const rankOf = (id: string) => {
  const index = (EFFORT_RANK as ReadonlyArray<string>).indexOf(id);
  return index === -1 ? null : index;
};

/**
 * Fallback scoring knobs, used only when the classifier cannot answer; each rule adds to the
 * score, and a score at `highAtScore` raises the tier to high. Nothing here lowers it.
 */
export const AUTO_EFFORT_KNOBS = {
  longPromptChars: 800,
  veryLongPromptChars: 4000,
  codeBlockPoints: 2,
  stackTracePoints: 2,
  longPromptPoints: 2,
  veryLongPromptPoints: 1,
  keywordPoints: 1,
  keywordPointsCap: 2,
  // A prompt with this many bullet or numbered items is several asks at once.
  manyAsksItems: 3,
  manyAsksPoints: 2,
  highAtScore: 2,
} as const;

const HEAVY_WORDS =
  /\b(plan|design|architect(?:ure)?|debug|investigate|why|refactor|review|audit|root cause|trade-?offs?)\b/gi;
export const TOP_PHRASES = /\b(think (?:very )?hard(?:er)?|think deeply|ultrathink|megathink)\b/i;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+\S/gm;
const STACK_TRACE = /(^|\n)\s+at\s+\S+\s*\(|Traceback \(most recent call last\)|\bError:.*\n\s+at /;

export interface AutoEffortScore {
  readonly tier: AutoEffortTier;
  readonly reasons: ReadonlyArray<string>;
}

/** The fallback tier from text rules alone: normal, high or top, never low. */
export function scoreAutoEffort(input: { readonly text: string }): AutoEffortScore {
  const k = AUTO_EFFORT_KNOBS;
  const text = input.text.trim();
  if (TOP_PHRASES.test(text)) return { tier: "top", reasons: ["asked to think hard"] };
  let score = 0;
  const reasons: string[] = [];
  if (/```/.test(text)) {
    score += k.codeBlockPoints;
    reasons.push("code");
  }
  if (STACK_TRACE.test(text)) {
    score += k.stackTracePoints;
    reasons.push("stack trace");
  }
  if (text.length >= k.longPromptChars) {
    score += k.longPromptPoints;
    reasons.push("long");
  }
  if (text.length >= k.veryLongPromptChars) score += k.veryLongPromptPoints;
  const items = (text.match(LIST_ITEM) ?? []).length;
  if (items >= k.manyAsksItems) {
    score += k.manyAsksPoints;
    reasons.push(`${items} asks`);
  }
  const keywords = new Set((text.match(HEAVY_WORDS) ?? []).map((word) => word.toLowerCase()));
  if (keywords.size > 0) {
    score += Math.min(keywords.size * k.keywordPoints, k.keywordPointsCap);
    reasons.push(`keywords: ${[...keywords].join(", ")}`);
  }
  if (score >= k.highAtScore) return { tier: "high", reasons };
  return { tier: "normal", reasons };
}

export const supportsAutoEffort = (driver: string) => driver in AUTO_EFFORT_OPTION_ID;

/** What a model's catalog says about effort: the levels it offers and its own default level. */
export interface ModelEffortChoices {
  readonly available: ReadonlyArray<string>;
  readonly defaultLevel?: string | undefined;
}

/**
 * Reads a model's effort descriptor. Auto is not a level, and neither is Claude's "default"
 * (it sends no effort), so a model whose default is "default" has no concrete default level.
 */
export function modelEffortChoices(
  capabilities: ModelCapabilities | null | undefined,
  driver: string,
): ModelEffortChoices {
  const optionId = AUTO_EFFORT_OPTION_ID[driver];
  const descriptor = capabilities?.optionDescriptors?.find(
    (candidate) => candidate.id === optionId && candidate.type === "select",
  );
  if (descriptor?.type !== "select") return { available: [] };
  const levels = descriptor.options.filter((option) => rankOf(option.id) !== null);
  const defaultLevel = levels.find((option) => option.isDefault)?.id;
  return {
    available: levels.map((option) => option.id),
    ...(defaultLevel === undefined ? {} : { defaultLevel }),
  };
}

/** The effort choices of the catalog model a selection names (its slug or an alias). */
export function modelEffortChoicesFor(
  models:
    | ReadonlyArray<{
        readonly slug: string;
        readonly aliases?: ReadonlyArray<string> | undefined;
        readonly capabilities?: ModelCapabilities | null | undefined;
      }>
    | undefined,
  slug: string,
  driver: string,
): ModelEffortChoices {
  const wanted = slug.trim().toLowerCase();
  const model =
    models?.find((candidate) => candidate.slug.toLowerCase() === wanted) ??
    models?.find((candidate) => candidate.aliases?.some((alias) => alias.toLowerCase() === wanted));
  return modelEffortChoices(model?.capabilities, driver);
}

/**
 * The level Auto picks for this prompt, or null for a driver without Auto. `tier` is the
 * classifier's pick; without one, the text rules pick (never low). Normal is the model's own
 * default level, and no tier lands below it unless it is the low tier. `available` (the model's
 * effort option ids) clamps the pick to the nearest level the model offers.
 */
export function resolveAutoEffort(input: {
  readonly driver: string;
  readonly text: string;
  readonly tier?: AutoEffortTier | undefined;
  readonly available?: ReadonlyArray<string> | undefined;
  readonly defaultLevel?: string | undefined;
}): { readonly level: string; readonly tier: AutoEffortTier } | null {
  const ladder = AUTO_EFFORT_LEVELS[input.driver];
  const fallback = AUTO_EFFORT_NORMAL_FALLBACK[input.driver];
  if (!ladder || fallback === undefined) return null;
  const tier = input.tier ?? scoreAutoEffort(input).tier;
  const normal =
    input.defaultLevel !== undefined && rankOf(input.defaultLevel) !== null
      ? input.defaultLevel
      : fallback;
  const higher = (level: string) =>
    (rankOf(level) ?? 0) >= (rankOf(normal) ?? 0) ? level : normal;
  const level =
    tier === "normal"
      ? normal
      : tier === "low"
        ? ladder.low
        : higher(tier === "high" ? ladder.high : ladder.top);
  const available = input.available?.filter((id) => rankOf(id) !== null);
  if (!available || available.length === 0 || available.includes(level)) return { level, tier };
  const wanted = rankOf(level) ?? 0;
  const nearest = [...available].toSorted(
    (left, right) =>
      Math.abs((rankOf(left) ?? 0) - wanted) - Math.abs((rankOf(right) ?? 0) - wanted),
  )[0];
  return { level: nearest ?? level, tier };
}

/**
 * A manual effort pick is for one prompt, so it must not be remembered as the sticky default a
 * new thread starts from. Returns the options without the effort pick, or undefined when none
 * are left.
 */
export function withoutOneShotEffort<O extends { readonly id: string }>(
  options: ReadonlyArray<O> | undefined,
  driver: string,
): ReadonlyArray<O> | undefined {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (options === undefined || id === undefined) return options;
  const rest = options.filter((option) => option.id !== id);
  return rest.length === 0 ? undefined : rest;
}

export function effortOptionValue(
  selection: SelectionLike,
  driver: string,
): string | boolean | undefined {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  return id === undefined ? undefined : selection.options?.find((o) => o.id === id)?.value;
}

function withOption<S extends SelectionLike>(
  selection: S,
  id: string,
  value: string | boolean | undefined,
): S {
  const rest = (selection.options ?? []).filter((option) => option.id !== id);
  return { ...selection, options: value === undefined ? rest : [...rest, { id, value }] };
}

/**
 * The selection a run uses: Auto replaced by its resolved level, plus the from-Auto marker and,
 * when the classifier gave one, its reason.
 */
export function withAutoLevel<S extends SelectionLike>(
  selection: S,
  driver: string,
  level: string,
  reason?: string,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (id === undefined) return selection;
  const marked = withOption(withOption(selection, id, level), AUTO_EFFORT_MARKER, true);
  return withOption(marked, AUTO_EFFORT_REASON, reason?.trim() ? reason.trim() : undefined);
}

export const isAutoRun = (selection: SelectionLike) =>
  selection.options?.some((option) => option.id === AUTO_EFFORT_MARKER && option.value === true) ??
  false;

export const withoutAutoMarker = <S extends SelectionLike>(selection: S): S =>
  selection.options?.some(
    (option) => option.id === AUTO_EFFORT_MARKER || option.id === AUTO_EFFORT_REASON,
  )
    ? ({
        ...selection,
        options: (selection.options ?? []).filter(
          (option) => option.id !== AUTO_EFFORT_MARKER && option.id !== AUTO_EFFORT_REASON,
        ),
      } as S)
    : selection;

/**
 * What a send leaves on the thread. The thread's effort is its mode (Auto or a lock) and a
 * different effort on one send is a one-shot, so the thread keeps its own effort option while
 * the model, instance and other options follow the send.
 */
export function threadSelectionAfterSend<S extends SelectionLike>(
  sent: S,
  thread: SelectionLike,
  driver: string,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (id === undefined) return sent;
  if (sent.instanceId !== thread.instanceId) return sent;
  const mode = thread.options?.find((option) => option.id === id)?.value;
  return withOption(sent, id, typeof mode === "string" ? mode : undefined);
}

/**
 * Whether Auto picks this send's level: a driver with Auto and an effort of Auto or none. No
 * effort at all counts as Auto too, so threads from before Auto and MCP sends behave the same as
 * the composer's default. The server asks the classifier only when this holds.
 */
export function needsAutoEffort(driver: string, sent: SelectionLike): boolean {
  if (!supportsAutoEffort(driver)) return false;
  const asked = effortOptionValue(sent, driver);
  return asked === undefined || asked === AUTO_EFFORT;
}

/**
 * Resolves a send. `selection` is what the run uses; `threadSelection` is what the thread keeps.
 * `tier` and `reason` come from the classifier; without a tier the text rules decide.
 */
export function resolveSendSelection<S extends SelectionLike>(input: {
  readonly driver: string;
  readonly sent: S;
  readonly thread: SelectionLike;
  readonly text: string;
  readonly tier?: AutoEffortTier | undefined;
  readonly reason?: string | undefined;
  readonly choices?: ModelEffortChoices | undefined;
  readonly sideChat?: boolean | undefined;
}): { readonly selection: S; readonly threadSelection: S } {
  const { driver, sent } = input;
  const threadSelection = threadSelectionAfterSend(sent, input.thread, driver);
  if (!supportsAutoEffort(driver)) return { selection: sent, threadSelection: sent };
  // The run never keeps a stray "auto".
  if (!needsAutoEffort(driver, sent)) return { selection: sent, threadSelection };
  const picked = resolveAutoEffort({
    driver,
    text: input.text,
    tier: input.tier,
    available: input.choices?.available,
    defaultLevel: input.choices?.defaultLevel,
  });
  const turnSelection = sideChatAutoModel(input);
  const reason =
    turnSelection.model === sent.model
      ? input.reason
      : `Sonnet · ${input.tier}: ${input.reason ?? ""}`.trim();
  return {
    selection:
      picked === null ? turnSelection : withAutoLevel(turnSelection, driver, picked.level, reason),
    threadSelection,
  };
}

export function sideChatAutoModel<S extends SelectionLike>(input: {
  readonly driver: string;
  readonly sent: S;
  readonly sideChat?: boolean | undefined;
  readonly tier?: AutoEffortTier | undefined;
}): S {
  return input.sideChat === true &&
    input.driver === "claudeAgent" &&
    /^claude-opus(?:-|$)/u.test(input.sent.model) &&
    needsAutoEffort(input.driver, input.sent) &&
    (input.tier === "low" || input.tier === "normal")
    ? { ...input.sent, model: "claude-sonnet-5-5" }
    : input.sent;
}

/**
 * Which layer holds a locked thread's level, for the lock icon and tooltip. A thread starts from
 * the project's default, then the global one, so a thread level that matches a default was
 * locked there; otherwise the lock belongs to the thread alone. Auto is never a lock.
 */
export type EffortLockLayer = "thread" | "project" | "global";

export function effortLockLayer(input: {
  readonly driver: string;
  readonly thread: SelectionLike | null | undefined;
  readonly project: SelectionLike | null | undefined;
  readonly global: SelectionLike | null | undefined;
}): { readonly layer: EffortLockLayer; readonly level: string } | null {
  const value = (selection: SelectionLike | null | undefined) => {
    const level = selection ? effortOptionValue(selection, input.driver) : undefined;
    return typeof level === "string" && level !== AUTO_EFFORT ? level : null;
  };
  const level = value(input.thread);
  if (level === null) return null;
  if (value(input.project) === level) return { layer: "project", level };
  if (value(input.global) === level) return { layer: "global", level };
  return { layer: "thread", level };
}

/** The selection with its effort set to Auto (unlock) or a level (lock). */
export function withEffortMode<S extends SelectionLike>(
  selection: S,
  driver: string,
  mode: string,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  return id === undefined ? selection : withOption(selection, id, mode);
}

const EFFORT_OPTION_IDS = new Set(Object.values(AUTO_EFFORT_OPTION_ID));

/**
 * The level Auto picked for a run and the classifier's reason, recorded even when a handoff row
 * replaces the switch divider.
 */
export function autoEffortOf(to: SelectionLike): {
  autoEffort?: string;
  autoEffortReason?: string;
} {
  if (!isAutoRun(to)) return {};
  const level = to.options?.find((option) => EFFORT_OPTION_IDS.has(option.id))?.value;
  if (typeof level !== "string") return {};
  const reason = to.options?.find((option) => option.id === AUTO_EFFORT_REASON)?.value;
  return {
    autoEffort: level,
    ...(typeof reason === "string" && reason !== "" ? { autoEffortReason: reason } : {}),
  };
}

/**
 * What a run's user message records: the Auto level, and the model switch divider only for
 * changes Auto did not make itself (its own effort changes, and the marker, never show).
 */
export function autoEffortSwitch<S extends SelectionLike>(
  from: S | undefined,
  to: S,
  equal: (left: S, right: S) => boolean,
): { autoEffort?: string; autoEffortReason?: string; modelSwitch?: { from: S; to: S } } {
  const cleanTo = withoutAutoMarker(to);
  const cleanFrom = from === undefined ? undefined : withoutAutoMarker(from);
  if (!isAutoRun(to)) {
    return cleanFrom === undefined || equal(cleanFrom, cleanTo)
      ? {}
      : { modelSwitch: { from: cleanFrom, to: cleanTo } };
  }
  const recorded = autoEffortOf(to);
  const withoutEffort = (selection: S): S => ({
    ...selection,
    options: (selection.options ?? []).filter((option) => !EFFORT_OPTION_IDS.has(option.id)),
  });
  const modelChanged =
    cleanFrom !== undefined && !equal(withoutEffort(cleanFrom), withoutEffort(cleanTo));
  return {
    ...recorded,
    ...(modelChanged ? { modelSwitch: { from: cleanFrom, to: cleanTo } } : {}),
  };
}

/**
 * Adds Auto as the first, selected effort choice of a Claude or Codex model so every client's
 * picker offers it. The model's own default keeps its `isDefault` flag: that is the level Auto's
 * normal tier resolves to. A model without an effort choice is left alone.
 */
export function withAutoEffort(
  capabilities: ModelCapabilities | null,
  driver: string,
): ModelCapabilities | null {
  const optionId = AUTO_EFFORT_OPTION_ID[driver];
  const descriptors = capabilities?.optionDescriptors;
  if (!capabilities || !descriptors || optionId === undefined) return capabilities;
  const index = descriptors.findIndex(
    (descriptor) =>
      descriptor.id === optionId &&
      descriptor.type === "select" &&
      descriptor.options.length > 0 &&
      !descriptor.options.some((option) => option.id === AUTO_EFFORT),
  );
  const effort = descriptors[index];
  if (effort?.type !== "select") return capabilities;
  const previousDefault = effort.options.find((option) => option.isDefault)?.id;
  const next: ProviderOptionDescriptor = {
    ...effort,
    options: [{ id: AUTO_EFFORT, label: "Auto" }, ...effort.options],
    ...(effort.currentValue === undefined || effort.currentValue === previousDefault
      ? { currentValue: AUTO_EFFORT }
      : {}),
  };
  return { ...capabilities, optionDescriptors: descriptors.toSpliced(index, 1, next) };
}

/** A stray Auto that reached a provider (a thread's mode, a text-generation pick) means unset. */
export const unlessAuto = (value: string | undefined): string | undefined =>
  value === AUTO_EFFORT ? undefined : value;
