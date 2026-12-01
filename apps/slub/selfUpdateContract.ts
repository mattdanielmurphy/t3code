import * as Schema from "effect/Schema";

export const SelfUpdateStatus = Schema.Struct({
  state: Schema.Literals(["building", "waiting", "updating", "updated", "failed"]),
  logPath: Schema.String,
});
export type SelfUpdateStatus = typeof SelfUpdateStatus.Type;
export const SelfUpdateStatusResult = Schema.NullOr(SelfUpdateStatus);
export class SelfUpdateError extends Schema.TaggedError<SelfUpdateError>()("SelfUpdateError", {
  message: Schema.String,
}) {}

export function selfUpdatePresentation(status: SelfUpdateStatus | null) {
  switch (status?.state) {
    case "building":
      return { icon: "checking", disabled: true } as const;
    case "waiting":
      return { icon: "downloaded", disabled: false } as const;
    case "updating":
      return { icon: "checking", disabled: true } as const;
    case "failed":
      return { icon: "idle", disabled: true } as const;
    default:
      return null;
  }
}
