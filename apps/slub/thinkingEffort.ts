import type { ModelCapabilities, ProviderOptionDescriptor } from "@t3tools/contracts";

// Auto thinking level: a pure, instant picker for Claude and Codex plus the selection helpers
// around it. No model call. A model-based picker can replace `scoreAutoEffort` later; callers
// only depend on `resolveAutoEffort`.

export const AUTO_EFFORT = "auto";
/** Set on a run's selection when its effort level came from Auto. */
export const AUTO_EFFORT_MARKER = "effortAuto";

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

/** The one table to tweak: which level each tier maps to, per driver. */
export const AUTO_EFFORT_LEVELS: Readonly<
  Record<string, Readonly<Record<AutoEffortTier, string>>>
> = {
  claudeAgent: { low: "low", normal: "medium", high: "high", top: "xhigh" },
  codex: { low: "low", normal: "medium", high: "high", top: "xhigh" },
};

/** Scoring knobs; each rule adds to the score, thresholds pick the tier. */
export const AUTO_EFFORT_KNOBS = {
  shortFollowUpChars: 60,
  longPromptChars: 1200,
  veryLongPromptChars: 4000,
  codeBlockPoints: 2,
  stackTracePoints: 2,
  longPromptPoints: 2,
  veryLongPromptPoints: 1,
  keywordPoints: 1,
  keywordPointsCap: 2,
  highAtScore: 2,
  // A follow-up this short, with no heavy signal, drops to the low tier.
  lowOnlyAfterTurns: 1,
} as const;

const HEAVY_WORDS =
  /\b(plan|design|architect(?:ure)?|debug|investigate|why|refactor|review|audit|root cause|trade-?offs?)\b/gi;
const TOP_PHRASES = /\b(think (?:very )?hard(?:er)?|think deeply|ultrathink|megathink)\b/i;
const STACK_TRACE = /(^|\n)\s+at\s+\S+\s*\(|Traceback \(most recent call last\)|\bError:.*\n\s+at /;

export interface AutoEffortScore {
  readonly tier: AutoEffortTier;
  readonly reasons: ReadonlyArray<string>;
}

export function scoreAutoEffort(input: {
  readonly text: string;
  /** Earlier user turns in the thread; a first prompt is never a "short follow-up". */
  readonly priorTurns: number;
}): AutoEffortScore {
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
  const keywords = new Set((text.match(HEAVY_WORDS) ?? []).map((word) => word.toLowerCase()));
  if (keywords.size > 0) {
    score += Math.min(keywords.size * k.keywordPoints, k.keywordPointsCap);
    reasons.push(`keywords: ${[...keywords].join(", ")}`);
  }
  if (score >= k.highAtScore) return { tier: "high", reasons };
  if (
    score === 0 &&
    text.length <= k.shortFollowUpChars &&
    input.priorTurns >= k.lowOnlyAfterTurns
  ) {
    return { tier: "low", reasons: ["short follow-up"] };
  }
  return { tier: "normal", reasons };
}

export const supportsAutoEffort = (driver: string) => driver in AUTO_EFFORT_OPTION_ID;

/**
 * The level Auto picks for this prompt, or null for a driver without Auto. `available` (the
 * model's effort option ids) clamps the pick to the nearest level the model offers; the server
 * has no model catalog at send time, so it resolves without it.
 */
export function resolveAutoEffort(input: {
  readonly driver: string;
  readonly text: string;
  readonly priorTurns: number;
  readonly available?: ReadonlyArray<string> | undefined;
}): { readonly level: string; readonly tier: AutoEffortTier } | null {
  const ladder = AUTO_EFFORT_LEVELS[input.driver];
  if (!ladder) return null;
  const { tier } = scoreAutoEffort(input);
  const level = ladder[tier];
  const available = input.available?.filter((id) => id !== AUTO_EFFORT);
  if (!available || available.length === 0 || available.includes(level)) return { level, tier };
  const order = Object.values(ladder).filter((id, index, all) => all.indexOf(id) === index);
  const rank = (id: string) => order.indexOf(id);
  const wanted = rank(level);
  const nearest = [...available].toSorted(
    (left, right) => Math.abs(rank(left) - wanted) - Math.abs(rank(right) - wanted),
  )[0];
  return { level: nearest ?? level, tier };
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

/** The selection a run uses: Auto replaced by its resolved level, plus the from-Auto marker. */
export function withAutoLevel<S extends SelectionLike>(
  selection: S,
  driver: string,
  level: string,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (id === undefined) return selection;
  return withOption(withOption(selection, id, level), AUTO_EFFORT_MARKER, true);
}

export const isAutoRun = (selection: SelectionLike) =>
  selection.options?.some((option) => option.id === AUTO_EFFORT_MARKER && option.value === true) ??
  false;

export const withoutAutoMarker = <S extends SelectionLike>(selection: S): S =>
  isAutoRun(selection)
    ? ({
        ...selection,
        options: (selection.options ?? []).filter((option) => option.id !== AUTO_EFFORT_MARKER),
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

/** Resolves a send. `selection` is what the run uses; `threadSelection` is what the thread keeps. */
export function resolveSendSelection<S extends SelectionLike>(input: {
  readonly driver: string;
  readonly sent: S;
  readonly thread: SelectionLike;
  readonly text: string;
  readonly priorTurns: number;
}): { readonly selection: S; readonly threadSelection: S } {
  const { driver, sent } = input;
  const threadSelection = threadSelectionAfterSend(sent, input.thread, driver);
  if (!supportsAutoEffort(driver)) return { selection: sent, threadSelection: sent };
  // No effort at all counts as Auto too, so threads from before Auto and MCP sends behave the
  // same as the composer's default; the run never keeps a stray "auto".
  const asked = effortOptionValue(sent, driver);
  if (asked !== undefined && asked !== AUTO_EFFORT) {
    return { selection: sent, threadSelection };
  }
  const picked = resolveAutoEffort({ driver, text: input.text, priorTurns: input.priorTurns });
  return {
    selection: picked === null ? sent : withAutoLevel(sent, driver, picked.level),
    threadSelection,
  };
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
 * What a run's user message records: the Auto level, and the model switch divider only for
 * changes Auto did not make itself (its own effort changes, and the marker, never show).
 */
export function autoEffortSwitch<S extends SelectionLike>(
  from: S | undefined,
  to: S,
  equal: (left: S, right: S) => boolean,
): { autoEffort?: string; modelSwitch?: { from: S; to: S } } {
  const cleanTo = withoutAutoMarker(to);
  const cleanFrom = from === undefined ? undefined : withoutAutoMarker(from);
  if (!isAutoRun(to)) {
    return cleanFrom === undefined || equal(cleanFrom, cleanTo)
      ? {}
      : { modelSwitch: { from: cleanFrom, to: cleanTo } };
  }
  const level = to.options?.find((option) => EFFORT_OPTION_IDS.has(option.id))?.value;
  const withoutEffort = (selection: S): S => ({
    ...selection,
    options: (selection.options ?? []).filter((option) => !EFFORT_OPTION_IDS.has(option.id)),
  });
  const modelChanged =
    cleanFrom !== undefined && !equal(withoutEffort(cleanFrom), withoutEffort(cleanTo));
  return {
    ...(typeof level === "string" ? { autoEffort: level } : {}),
    ...(modelChanged ? { modelSwitch: { from: cleanFrom, to: cleanTo } } : {}),
  };
}

/**
 * Adds Auto as the first, default effort choice of a Claude or Codex model so every client's
 * picker offers it. A model without an effort choice is left alone.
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
    options: [
      { id: AUTO_EFFORT, label: "Auto", isDefault: true },
      ...effort.options.map(({ isDefault: _isDefault, ...option }) => option),
    ],
    ...(effort.currentValue === undefined || effort.currentValue === previousDefault
      ? { currentValue: AUTO_EFFORT }
      : {}),
  };
  return { ...capabilities, optionDescriptors: descriptors.toSpliced(index, 1, next) };
}

/** A stray Auto that reached a provider (a thread's mode, a text-generation pick) means unset. */
export const unlessAuto = (value: string | undefined): string | undefined =>
  value === AUTO_EFFORT ? undefined : value;
