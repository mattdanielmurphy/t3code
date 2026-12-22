import type { ModelCapabilities, ProviderOptionDescriptor } from "@t3tools/contracts";

// Auto thinking level for Claude and Codex plus the selection helpers around it. The tier is
// picked by a small fast model at send time (autoEffortClassifier.ts); the text rules below are
// only its fallback, and they can only raise the model's own default level, never lower it.

export const AUTO_EFFORT = "auto";
/** Set on a run's selection when its effort level came from Auto. */
export const AUTO_EFFORT_MARKER = "effortAuto";
/** Set next to the marker: the classifier's short reason for the level, for the message label. */
export const AUTO_EFFORT_REASON = "effortAutoReason";
/**
 * Set on a send's selection when its level was chosen on purpose for that one message (a person's
 * pick in the composer, or an agent's `effort`). A level without it is stale state and counts as
 * Auto, so copied or leftover levels can never pin a send.
 */
export const EFFORT_PICK_MARKER = "effortPick";
/**
 * Set on a thread's selection when a person locked its level. A thread level without it is not a
 * lock: threads only ever keep Auto or a lock, never a level copied from a run, default or agent.
 */
export const EFFORT_LOCK_MARKER = "effortLock";
/** Every option id this file adds; none of them belongs to a provider. */
const SLUB_EFFORT_MARKERS = new Set([
  AUTO_EFFORT_MARKER,
  AUTO_EFFORT_REASON,
  EFFORT_PICK_MARKER,
  EFFORT_LOCK_MARKER,
]);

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
 * The server keeps a level above the user's effort cap (Claude's `maxEffortLevel`) as an option
 * labelled "… (capped to …)" so stored picks stay valid. It would only run as the cap, so the
 * menu and Auto skip it; a stored pick of it clamps to the nearest level left.
 */
const CAPPED_LABEL = / \(capped to [^)]+\)$/;

/**
 * Reads a model's effort descriptor. Auto is not a level, and neither is Claude's "default"
 * (it sends no effort), so a model whose default is "default" has no concrete default level.
 * Levels above the user's effort cap are left out.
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
  const levels = descriptor.options.filter(
    (option) => rankOf(option.id) !== null && !CAPPED_LABEL.test(option.label),
  );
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
 * The safety net under the classifier: a real-system investigation (the machine, its memory,
 * processes, logs) is never rated below high, and one that is also a repeated or multi-symptom
 * failure is top. It replaces the old blanket Sol floor: simple prompts stay cheap, a serious
 * diagnostic cannot be under-thought on any model. xhigh is otherwise only for top or a manual pick.
 */
const SYSTEM_TARGET =
  /\b(memory|ram|swap|cpu|disk|processes?|kernel|launchd|daemons?|crash(?:es|ed|ing)?|freez(?:e|es|ing)|hangs?|leaks?|logs?|activity monitor|my (?:mac|machine|computer|laptop|server|vps)|this (?:mac|machine|computer))\b/i;
const DIAGNOSTIC_INTENT =
  /\b(why|what(?:'s| is| are)? (?:using|eating|causing|hogging|going on|wrong)|investigat\w*|diagnos\w*|figure out|find out|root cause|keeps? (?:happening|crashing|freezing|growing)|spik\w+|slow(?:ing|er)?|ballooning|out of)\b/i;
const REPEATED_FAILURE = /\b(again|still|keeps?|every time|repeatedly|third time|multiple)\b/i;

export function escalateForDiagnostics(tier: AutoEffortTier, text: string): AutoEffortTier {
  if (tier === "top") return tier;
  const body = text.trim();
  if (!SYSTEM_TARGET.test(body) || !DIAGNOSTIC_INTENT.test(body)) return tier;
  const multi =
    STACK_TRACE.test(body) ||
    (body.match(LIST_ITEM) ?? []).length >= 3 ||
    REPEATED_FAILURE.test(body);
  if (multi) return "top";
  return tier === "high" ? tier : "high";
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
  const tier = escalateForDiagnostics(input.tier ?? scoreAutoEffort(input).tier, input.text);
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
  const rest = options.filter((option) => option.id !== id && !SLUB_EFFORT_MARKERS.has(option.id));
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

/** The selection without any of Slub's effort markers (Auto, reason, pick, lock). */
export const withoutAutoMarker = <S extends SelectionLike>(selection: S): S =>
  withoutSlubMarkers(selection);

const hasFlag = (selection: SelectionLike | null | undefined, id: string) =>
  selection?.options?.some((option) => option.id === id && option.value === true) ?? false;

/** The effort level a selection holds under any Auto driver's option id. */
const anyEffortLevel = (selection: SelectionLike | null | undefined): string | undefined => {
  const value = selection?.options?.find((option) => EFFORT_OPTION_IDS.has(option.id))?.value;
  return typeof value === "string" ? value : undefined;
};

const withoutSlubMarkers = <S extends SelectionLike>(selection: S): S =>
  selection.options?.some((option) => SLUB_EFFORT_MARKERS.has(option.id))
    ? ({
        ...selection,
        options: (selection.options ?? []).filter((option) => !SLUB_EFFORT_MARKERS.has(option.id)),
      } as S)
    : selection;

/** An explicit thread default, including Auto. An unmarked selection inherits. */
export function threadLockLevel(selection: SelectionLike | null | undefined): string | null {
  const marker = selection?.options?.find((option) => option.id === EFFORT_LOCK_MARKER)?.value;
  if (typeof marker === "string") return effortDefaultLevel(marker);
  if (marker !== true) return null;
  const legacy = anyEffortLevel(selection);
  return legacy === AUTO_EFFORT ? null : effortDefaultLevel(legacy);
}

export const isEffortPick = (selection: SelectionLike | null | undefined) =>
  hasFlag(selection, EFFORT_PICK_MARKER);

/** A selection for one send at `level` (Auto included), chosen on purpose. */
export function withEffortPick<S extends SelectionLike>(
  selection: S,
  driver: string,
  level: string,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (id === undefined) return selection;
  const lock = threadLockLevel(selection);
  const picked = withOption(
    withOption(withoutSlubMarkers(selection), id, level),
    EFFORT_PICK_MARKER,
    true,
  );
  return lock === null ? picked : withOption(picked, EFFORT_LOCK_MARKER, lock);
}

/** A thread default, or an unmarked selection that inherits. */
export function withThreadLock<S extends SelectionLike>(
  selection: S,
  driver: string,
  level: string | null,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  if (id === undefined) return withoutSlubMarkers(selection);
  const bare = withOption(withoutSlubMarkers(selection), id, level ?? AUTO_EFFORT);
  return level === null ? bare : withOption(bare, EFFORT_LOCK_MARKER, level);
}

/**
 * Inherit the broader default. The false marker distinguishes clearing from an unrelated write.
 */
export function withThreadUnlock<S extends SelectionLike>(selection: S, driver: string): S {
  return AUTO_EFFORT_OPTION_ID[driver] === undefined
    ? withoutSlubMarkers(selection)
    : withOption(withThreadLock(selection, driver, null), EFFORT_LOCK_MARKER, false);
}

/**
 * What a thread keeps when its selection is rewritten (a model change, a run starting, a resend):
 * a marked lock sets the lock, a marked unlock goes back to Auto, and anything else (a run's
 * resolved level, a pick, an agent's effort, a default's level) keeps the thread's current mode.
 */
export function threadModeAfterSet<S extends SelectionLike>(
  next: S,
  previous: SelectionLike | null | undefined,
  driver: string | undefined,
): S {
  if (driver === undefined || !supportsAutoEffort(driver)) return withoutSlubMarkers(next);
  if (threadLockLevel(next) !== null) return threadModeOf(next, driver);
  const unlock = next.options?.some(
    (option) => option.id === EFFORT_LOCK_MARKER && option.value === false,
  );
  return withThreadLock(next, driver, unlock ? null : threadLockLevel(previous));
}

/**
 * The selection for a thread an agent makes (t3_thread_launch, a delegated child): an effort the
 * agent set becomes the thread's lock, so the thread shows that level and Auto never overrides it.
 * Omitting effort leaves the thread inheriting the broader default.
 */
export function agentThreadLock<S extends SelectionLike>(selection: S, driver: string): S {
  const level = effortOptionValue(selection, driver);
  return withThreadLock(selection, driver, typeof level === "string" ? level : null);
}

/** A delegated child's selection: the agent's requested effort locks it; an inherited one never does. */
export function requestedEffortLock<S extends SelectionLike>(
  selection: S,
  driver: string,
  requested: ReadonlyArray<{ readonly id: string }> | undefined,
): S {
  const id = AUTO_EFFORT_OPTION_ID[driver];
  return id !== undefined && requested?.some((option) => option.id === id)
    ? agentThreadLock(selection, driver)
    : withoutSlubMarkers(selection);
}

/**
 * The composer rebuilds options from the model's descriptors, which drops Slub's markers. This
 * puts the pick and lock markers from the stored options back on the rebuilt ones.
 */
export function keepEffortMarkers<O extends { readonly id: string; readonly value: unknown }>(
  built: ReadonlyArray<O> | undefined,
  source: ReadonlyArray<O> | null | undefined,
): ReadonlyArray<O> | undefined {
  const markers = (source ?? []).filter(
    (option) => option.id === EFFORT_PICK_MARKER || option.id === EFFORT_LOCK_MARKER,
  );
  if (markers.length === 0) return built;
  return [...(built ?? []).filter((option) => !SLUB_EFFORT_MARKERS.has(option.id)), ...markers];
}

/**
 * What a thread may keep: Auto, or a lock (a person's, or the level an agent made the thread at).
 * Every write of a thread's selection goes through this, so a run's resolved level, a default's
 * level or an agent's per-message effort can never become a lock. Other drivers only lose Slub's markers.
 */
export function threadModeOf<S extends SelectionLike>(selection: S, driver: string | undefined): S {
  if (driver === undefined || !supportsAutoEffort(driver)) return withoutSlubMarkers(selection);
  return withThreadLock(selection, driver, threadLockLevel(selection));
}

export function effortDefaultLevel(value: string | null | undefined): string | null {
  return value != null && (value === AUTO_EFFORT || rankOf(value) !== null) ? value : null;
}

export function projectDefaultLevel(
  settings:
    | {
        readonly slubEffortProjectDefaults?: Readonly<Record<string, string>>;
        readonly slubEffortProjectLocks?: Readonly<Record<string, string>>;
      }
    | null
    | undefined,
  projectId: string | null | undefined,
): string | null {
  if (!settings || !projectId) return null;
  const current = settings.slubEffortProjectDefaults?.[projectId];
  if (current !== undefined) return effortDefaultLevel(current);
  // The old project lock used Auto to clear the lock.
  const legacy = settings.slubEffortProjectLocks?.[projectId];
  return legacy === AUTO_EFFORT ? null : effortDefaultLevel(legacy);
}

/**
 * What a send leaves on the thread: the model, instance and other options follow the send, the
 * thread keeps its own mode (its lock, else Auto). A pick on one send is never kept.
 */
export function threadSelectionAfterSend<S extends SelectionLike>(
  sent: S,
  thread: SelectionLike,
  driver: string,
): S {
  if (!supportsAutoEffort(driver)) return withoutSlubMarkers(sent);
  return withThreadLock(sent, driver, threadLockLevel(thread));
}

/**
 * The effort mode a send runs at, highest first: the message's own pick, the thread's lock, the
 * project default, the app default, then Auto. A level with no pick marker is stale and does not count.
 */
export function sendEffortMode(input: {
  readonly driver: string;
  readonly sent: SelectionLike;
  readonly thread: SelectionLike | null | undefined;
  readonly projectDefault?: string | null | undefined;
  readonly appDefault?: string | null | undefined;
}): string {
  if (isEffortPick(input.sent)) {
    const picked = effortOptionValue(input.sent, input.driver) ?? anyEffortLevel(input.sent);
    if (typeof picked === "string") return picked;
  }
  return effortLockState(input)?.level ?? AUTO_EFFORT;
}

/** Whether Auto picks this send's level. The server asks the classifier only when this holds. */
export function autoPicksSend(input: Parameters<typeof sendEffortMode>[0]): boolean {
  return supportsAutoEffort(input.driver) && sendEffortMode(input) === AUTO_EFFORT;
}

/**
 * Whether a selection alone asks for Auto: an effort of Auto or none. Kept for callers that have
 * no thread; sends use `autoPicksSend`.
 */
export function needsAutoEffort(driver: string, sent: SelectionLike): boolean {
  if (!supportsAutoEffort(driver)) return false;
  const asked = effortOptionValue(sent, driver);
  return asked === undefined || asked === AUTO_EFFORT;
}

export const clampLevel = (level: string, available: ReadonlyArray<string> | undefined) => {
  const levels = available?.filter((id) => rankOf(id) !== null);
  if (!levels || levels.length === 0 || levels.includes(level) || rankOf(level) === null)
    return level;
  const wanted = rankOf(level) ?? 0;
  return (
    [...levels].toSorted(
      (left, right) =>
        Math.abs((rankOf(left) ?? 0) - wanted) - Math.abs((rankOf(right) ?? 0) - wanted),
    )[0] ?? level
  );
};

// Sol follows the normal ladder (its catalog default for normal, high for high, xhigh for top).
// Only its low tier is lifted to medium, because Sol at low skims.
const SOL_MODEL = /^gpt-[\d.]+-sol(?:-|$)/iu;

/**
 * Resolves a send. `selection` is what the run uses; `threadSelection` is what the thread keeps.
 * `tier` and `reason` come from the classifier; without a tier the text rules decide.
 */
export function resolveSendSelection<S extends SelectionLike>(input: {
  readonly driver: string;
  readonly sent: S;
  readonly thread: SelectionLike;
  readonly text: string;
  readonly projectDefault?: string | null | undefined;
  readonly appDefault?: string | null | undefined;
  readonly tier?: AutoEffortTier | undefined;
  readonly reason?: string | undefined;
  readonly choices?: ModelEffortChoices | undefined;
  readonly sideChat?: boolean | undefined;
}): { readonly selection: S; readonly threadSelection: S } {
  const { driver, sent } = input;
  const threadSelection = threadSelectionAfterSend(sent, input.thread, driver);
  if (!supportsAutoEffort(driver)) return { selection: sent, threadSelection };
  const mode = sendEffortMode(input);
  const bare = withoutSlubMarkers(sent);
  // A pick, thread lock or project lock runs at its level (the nearest one this model offers).
  if (mode !== AUTO_EFFORT) {
    return {
      selection: withEffortMode(bare, driver, clampLevel(mode, input.choices?.available)),
      threadSelection,
    };
  }
  const picked = resolveAutoEffort({
    driver,
    text: input.text,
    tier: input.tier,
    available: input.choices?.available,
    defaultLevel: input.choices?.defaultLevel,
  });
  const turnSelection = sideChatAutoModel({ ...input, sent: bare, auto: true });
  const level =
    picked !== null &&
    driver === "codex" &&
    SOL_MODEL.test(turnSelection.model) &&
    picked.level === "low"
      ? clampLevel("medium", input.choices?.available)
      : picked?.level;
  const reason =
    turnSelection.model === sent.model
      ? input.reason
      : `Sonnet · ${input.tier}: ${input.reason ?? ""}`.trim();
  return {
    selection:
      level === undefined
        ? withEffortMode(turnSelection, driver, AUTO_EFFORT)
        : withAutoLevel(turnSelection, driver, level, reason),
    threadSelection,
  };
}

/**
 * Opus side chats run low and normal Auto turns on Sonnet. `auto` says Auto picks this send; when
 * left out, a classifier tier (which only Auto sends get) stands for it.
 */
export function sideChatAutoModel<S extends SelectionLike>(input: {
  readonly driver: string;
  readonly sent: S;
  readonly sideChat?: boolean | undefined;
  readonly tier?: AutoEffortTier | undefined;
  readonly auto?: boolean | undefined;
}): S {
  return input.sideChat === true &&
    input.driver === "claudeAgent" &&
    /^claude-opus(?:-|$)/u.test(input.sent.model) &&
    (input.auto ?? input.tier !== undefined) &&
    (input.tier === "low" || input.tier === "normal")
    ? { ...input.sent, model: "claude-sonnet-5-5" }
    : input.sent;
}

export type EffortLockLayer = "thread" | "project" | "app";

export function effortLockState(input: {
  readonly thread: SelectionLike | null | undefined;
  readonly projectDefault?: string | null | undefined;
  readonly appDefault?: string | null | undefined;
}): { readonly layer: EffortLockLayer; readonly level: string } | null {
  const thread = threadLockLevel(input.thread);
  if (thread !== null) return { layer: "thread", level: thread };
  if (input.projectDefault != null) return { layer: "project", level: input.projectDefault };
  if (input.appDefault != null) return { layer: "app", level: input.appDefault };
  return null;
}

/** The selection with its effort set to `mode` (Auto or a level), markers untouched. */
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
