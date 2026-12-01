import * as Schema from "effect/Schema";
import {
  ChatAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
} from "../../packages/contracts/src/chatAttachment.ts";

/** How a thread ended, picked when settling it. Never sent to the agent. */
export const SETTLEMENT_OUTCOMES = ["worked", "didnt_work", "on_hold"] as const;
export const SettlementOutcome = Schema.Literals(SETTLEMENT_OUTCOMES);
export type SettlementOutcome = typeof SettlementOutcome.Type;

/** Older settlements fall off, so a thread that is settled and reopened often stays small. */
export const SETTLEMENTS_KEPT = 10;

/** What a settle command may carry. Both parts are optional: a plain settle sends neither. */
export const ThreadSettlementInput = Schema.Struct({
  note: Schema.optional(Schema.String),
  /** Images and files kept with the note. Uploads still pending are claimed by the thread on save. */
  attachments: Schema.optional(
    Schema.Array(ChatAttachment).check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS)),
  ),
  outcome: Schema.optional(SettlementOutcome),
});
export type ThreadSettlementInput = typeof ThreadSettlementInput.Type;

/** A saved Settlement. `settledAt` is a string so the JSON and decoded thread shapes agree. */
export const ThreadSettlement = Schema.Struct({
  settledAt: Schema.String,
  note: Schema.optional(Schema.String),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  outcome: Schema.optional(SettlementOutcome),
});
export type ThreadSettlement = typeof ThreadSettlement.Type;

export const ThreadSettlements = Schema.Array(ThreadSettlement);

/** The note trimmed and empty parts dropped; undefined when nothing is left to save. */
export function cleanSettlementInput(
  input:
    | {
        readonly note?: string | undefined;
        readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
        readonly outcome?: SettlementOutcome | undefined;
      }
    | undefined,
):
  | { note?: string; attachments?: ReadonlyArray<ChatAttachment>; outcome?: SettlementOutcome }
  | undefined {
  if (input === undefined) return undefined;
  const note = input.note?.trim() ?? "";
  const attachments = input.attachments ?? [];
  if (note === "" && attachments.length === 0 && input.outcome === undefined) return undefined;
  return {
    ...(note === "" ? {} : { note }),
    ...(attachments.length === 0 ? {} : { attachments }),
    ...(input.outcome === undefined ? {} : { outcome: input.outcome }),
  };
}

/** `{ settlement }` for a settle command, or nothing when the caller gave no note or outcome. */
export function settlementField(input: {
  readonly note?: string | undefined;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly outcome?: SettlementOutcome | undefined;
}): { settlement?: ThreadSettlementInput } {
  const cleaned = cleanSettlementInput(input);
  return cleaned === undefined ? {} : { settlement: cleaned };
}

/**
 * The thread fields a settle command changes about its Settlements: appends one when the command
 * carries a note or outcome, keeps the earlier ones otherwise. Adding a note to a thread that is
 * already settled replaces the note saved with that settle instead of stacking a second one.
 * Unsettling never touches the list, which is what keeps an earlier Settlement visible as history.
 */
export function settlementsPatch(
  existing: ReadonlyArray<ThreadSettlement> | undefined,
  input: ThreadSettlementInput | undefined,
  settledAt: string,
  alreadySettledAt: string | null,
): { settlements?: ReadonlyArray<ThreadSettlement> } {
  const cleaned = cleanSettlementInput(input);
  if (cleaned === undefined) return {};
  const { history } = splitSettlements(existing, {
    settled: alreadySettledAt !== null,
    settledAt: alreadySettledAt,
  });
  return { settlements: [...history, { settledAt, ...cleaned }].slice(-SETTLEMENTS_KEPT) };
}

/**
 * Splits a thread's Settlements for display, oldest first. While the thread is settled, the
 * Settlement saved with this settle (or added to it later) is the current one and goes on the
 * status line; everything else is history, shown as rows at the end of the thread. A plain settle
 * after an earlier note starts a new settle, so that older note stays history.
 */
export function splitSettlements(
  settlements: ReadonlyArray<ThreadSettlement> | undefined,
  thread: { readonly settled: boolean; readonly settledAt: string | null },
): { current: ThreadSettlement | undefined; history: ReadonlyArray<ThreadSettlement> } {
  const all = settlements ?? [];
  const latest = all.at(-1);
  const settledMs = thread.settledAt === null ? Number.NaN : Date.parse(thread.settledAt);
  if (!thread.settled || latest === undefined || !(Date.parse(latest.settledAt) >= settledMs)) {
    return { current: undefined, history: all };
  }
  return { current: latest, history: all.slice(0, -1) };
}
