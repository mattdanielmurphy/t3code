import * as Schema from "effect/Schema";

export const SelfUpdateStatus = Schema.Struct({
  state: Schema.Literals(["building", "waiting", "updating", "updated", "failed"]),
  logPath: Schema.String,
  /** The user asked to install as soon as the update is ready. */
  installQueued: Schema.Boolean,
  /** Unix seconds of the package handoff, unchanged across checks. */
  readySince: Schema.optionalKey(Schema.Number),
  waitReason: Schema.optionalKey(Schema.Literals(["work", "unknown", "foreground", "quit"])),
});
export type SelfUpdateStatus = typeof SelfUpdateStatus.Type;
export const SelfUpdateStatusResult = Schema.NullOr(SelfUpdateStatus);
export const SelfUpdateFixThread = Schema.Struct({
  threadId: Schema.String,
  draftId: Schema.String,
});
export const SelfUpdateFailure = Schema.Struct({
  message: Schema.String,
  since: Schema.Number,
  commit: Schema.NullOr(Schema.String),
  excerpt: Schema.String,
  error: Schema.String,
  logPath: Schema.String,
  repo: Schema.String,
  fixThread: Schema.NullOr(SelfUpdateFixThread),
});
export type SelfUpdateFailure = typeof SelfUpdateFailure.Type;
export const SelfUpdateFailureInput = Schema.Struct({ since: Schema.Number });
export const SelfUpdateFixThreadInput = Schema.Struct({
  since: Schema.Number,
  threadId: Schema.String,
  draftId: Schema.String,
});
export class SelfUpdateError extends Schema.TaggedError<SelfUpdateError>()("SelfUpdateError", {
  message: Schema.String,
}) {}

export function selfUpdatePresentation(status: SelfUpdateStatus | null) {
  switch (status?.state) {
    case "building":
      return { icon: "checking", disabled: status.installQueued } as const;
    case "waiting":
      return { icon: "downloaded", disabled: false } as const;
    case "updating":
      return { icon: "checking", disabled: true } as const;
    case "failed":
      return { icon: "idle", disabled: false } as const;
    default:
      return null;
  }
}

export type SelfUpdateCheck = "current" | "ready" | "available" | "failed";

export const selfUpdateCheckMessage = {
  current: "Slub Code is up to date",
  ready: "Slub Code update ready",
  available: "Slub Code update available",
  failed: "Could not check for Slub Code updates",
} satisfies Record<SelfUpdateCheck, string>;
