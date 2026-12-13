import * as Schema from "effect/Schema";
import type { SlubThreadSummary } from "./threadSummaryContract.ts";

export class SlubChainRotationError extends Schema.TaggedError<SlubChainRotationError>()(
  "SlubChainRotationError",
  { message: Schema.String },
) {}

/** The seed behind one "New session · from summary" divider. */
export const SlubChainSeedInput = Schema.Struct({
  threadId: Schema.String,
  runId: Schema.String,
});
export type SlubChainSeedInput = typeof SlubChainSeedInput.Type;

export const SlubChainSeedResult = Schema.Struct({
  /** The exact text the fresh session was given before the user's message; null if it is gone. */
  seed: Schema.NullOr(Schema.String),
  undone: Schema.Boolean,
  /** Undo works while the rotated run is still the thread's latest run. */
  canUndo: Schema.Boolean,
});
export type SlubChainSeedResult = typeof SlubChainSeedResult.Type;

export const SlubChainUndoResult = Schema.Struct({
  /** The run that sent the same prompt again on the earlier session. */
  rerunId: Schema.String,
});
export type SlubChainUndoResult = typeof SlubChainUndoResult.Type;

/** What a rotated run's first prompt records; the divider and undo read it. */
export type SlubRotationMark = "summary" | "undone";

/** A thread must have been idle this long (the prompt cache is gone by then). */
export const DEFAULT_IDLE_MINUTES = 60;
/** The session must hold more context than this since its last boundary. */
export const DEFAULT_MIN_CONTEXT_TOKENS = 40_000;
/** The last user message and the last assistant reply are each cut to this many characters. */
export const SEED_SIDE_MAX_CHARS = 2_000;
/** Characters per token for sessions whose provider reported no usage. */
const CHARS_PER_TOKEN = 4;

export interface RotationSettings {
  readonly enabled: boolean;
  readonly idleMinutes: number;
  readonly minContextTokens: number;
}

/** Reads the three settings, which the overlay adds to the server settings schema. */
export function rotationSettings(settings: unknown): RotationSettings {
  const raw = settings as {
    readonly chainRotationEnabled?: boolean;
    readonly chainRotationIdleMinutes?: number;
    readonly chainRotationMinContextTokens?: number;
  };
  return {
    enabled: raw.chainRotationEnabled !== false,
    idleMinutes: positiveOr(raw.chainRotationIdleMinutes, DEFAULT_IDLE_MINUTES),
    minContextTokens: positiveOr(raw.chainRotationMinContextTokens, DEFAULT_MIN_CONTEXT_TOKENS),
  };
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

export interface RotationFacts extends RotationSettings {
  readonly nowMs: number;
  /** What the sender passed: `false` keeps the old session, `true` already starts a new one. */
  readonly freshContext: boolean | undefined;
  /** The message joins or restarts a running turn. */
  readonly steersRunningTurn: boolean;
  /** Not a person's or an agent's new message: a schedule, a wake, a slash command, a retry. */
  readonly automatic: boolean;
  /** A live or queued run, a pending request, background work, or a fork or merge still applying. */
  readonly busy: boolean;
  readonly sideChat: boolean;
  readonly lastRun: {
    readonly ordinal: number;
    readonly status: string;
    readonly completedAtMs: number | null;
  } | null;
  readonly summary: Pick<SlubThreadSummary, "text" | "throughRunOrdinal"> | null;
  /** The provider's last reported context size for the current session, if it reported one. */
  readonly reportedContextTokens: number | null;
  /** Characters of conversation text since the session began; used when nothing was reported. */
  readonly transcriptChars: number;
}

export type RotationDecision =
  | {
      readonly rotate: true;
      readonly contextBasis: "reported" | "estimated";
      readonly contextTokens: number;
    }
  | { readonly rotate: false; readonly reason: RotationSkipReason };

export type RotationSkipReason =
  | "disabled"
  | "explicit-fresh-context"
  | "steers-running-turn"
  | "automatic"
  | "busy"
  | "side-chat"
  | "no-previous-run"
  | "last-run-not-completed"
  | "not-idle"
  | "no-summary"
  | "stale-summary"
  | "small-session";

/** Whether a send should start a fresh session seeded from the thread's summary. */
export function decideRotation(facts: RotationFacts): RotationDecision {
  const skip = (reason: RotationSkipReason): RotationDecision => ({ rotate: false, reason });
  if (!facts.enabled) return skip("disabled");
  // `true` is already a new session; `false` is the sender asking to keep the old one.
  if (facts.freshContext !== undefined) return skip("explicit-fresh-context");
  if (facts.steersRunningTurn) return skip("steers-running-turn");
  if (facts.automatic) return skip("automatic");
  if (facts.sideChat) return skip("side-chat");
  if (facts.busy) return skip("busy");
  if (facts.lastRun === null) return skip("no-previous-run");
  if (facts.lastRun.status !== "completed" || facts.lastRun.completedAtMs === null) {
    return skip("last-run-not-completed");
  }
  if (facts.nowMs - facts.lastRun.completedAtMs <= facts.idleMinutes * 60_000) {
    return skip("not-idle");
  }
  if (facts.summary === null || facts.summary.text.trim() === "") return skip("no-summary");
  if (facts.summary.throughRunOrdinal < facts.lastRun.ordinal) return skip("stale-summary");
  const reported = facts.reportedContextTokens;
  const contextBasis = reported === null ? "estimated" : "reported";
  const contextTokens = reported ?? Math.round(facts.transcriptChars / CHARS_PER_TOKEN);
  if (contextTokens <= facts.minContextTokens) return skip("small-session");
  return { rotate: true, contextBasis, contextTokens };
}

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  const head = Math.ceil(limit * 0.7);
  return `${trimmed.slice(0, head)}\n[…cut…]\n${trimmed.slice(trimmed.length - (limit - head))}`;
}

/**
 * The text a fresh session gets ahead of the user's message. It is model-facing: it says what
 * happened, gives the summary and the last exchange, and where the full history lives.
 */
export function buildSeedText(input: {
  readonly threadId: string;
  readonly summary: string;
  readonly lastUserMessage: string | null;
  readonly lastAssistantReply: string | null;
}): string {
  const parts = [
    "The agent session that worked on this thread was retired after a long idle stretch. You are a new session continuing the same conversation with the same user. Start from this summary rather than re-reading the whole thread.",
    `Summary of the thread so far:\n${input.summary.trim()}`,
  ];
  if (input.lastUserMessage !== null && input.lastUserMessage.trim() !== "") {
    parts.push(`Last user message:\n${clip(input.lastUserMessage, SEED_SIDE_MAX_CHARS)}`);
  }
  if (input.lastAssistantReply !== null && input.lastAssistantReply.trim() !== "") {
    parts.push(`Last assistant reply:\n${clip(input.lastAssistantReply, SEED_SIDE_MAX_CHARS)}`);
  }
  parts.push(
    `The full earlier history is available with t3_thread_read on thread ${input.threadId}. Read it only if the request needs detail this summary leaves out.`,
  );
  return parts.join("\n\n");
}

/** Undo is offered for a rotated run while it is still the thread's latest, and only once. */
export function canUndoRotation(input: {
  readonly mark: SlubRotationMark | undefined;
  readonly runOrdinal: number;
  readonly latestRunOrdinal: number;
}): boolean {
  return input.mark === "summary" && input.runOrdinal === input.latestRunOrdinal;
}

/** The divider's label: plain "New session" for a normal /clear. */
export function freshSessionLabel(mark: SlubRotationMark | undefined): string | null {
  return mark === undefined ? null : "New session · from summary";
}

/** The rows an undone rotation leaves behind: its prompt carries the mark. */
interface RotationMarkedItem {
  readonly type: string;
  readonly runId: string | null;
  readonly slubRotation?: SlubRotationMark | undefined;
}

/**
 * Runs a provider handoff may cover. An undone rotation's exchange was taken back: the earlier
 * session never saw it, and a later handoff (a model switch, a recovery) must not hand it over.
 */
export function withoutUndoneRotationRuns<Run extends { readonly id: string }>(
  runs: ReadonlyArray<Run>,
  turnItems: ReadonlyArray<RotationMarkedItem>,
): ReadonlyArray<Run> {
  const undone = new Set<string>();
  for (const item of turnItems) {
    if (item.type === "user_message" && item.runId !== null && item.slubRotation === "undone") {
      undone.add(item.runId);
    }
  }
  return undone.size === 0 ? runs : runs.filter((run) => !undone.has(run.id));
}
