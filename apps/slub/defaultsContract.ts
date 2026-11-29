import * as Schema from "effect/Schema";

export class SlubDefaultsError extends Schema.TaggedError<SlubDefaultsError>()(
  "SlubDefaultsError",
  { message: Schema.String },
) {}

/** Whether this machine owns the Slub checkout, and the defaults.json it currently holds. */
export const SlubDefaultsInfo = Schema.Struct({
  owner: Schema.Boolean,
  defaults: Schema.Record(Schema.String, Schema.Unknown),
});
export type SlubDefaultsInfo = typeof SlubDefaultsInfo.Type;

export const SlubPromoteDefaultInput = Schema.Struct({
  key: Schema.String,
  value: Schema.Unknown,
});
export type SlubPromoteDefaultInput = typeof SlubPromoteDefaultInput.Type;

export const SlubPromoteDefaultResult = Schema.Struct({
  changed: Schema.Boolean,
  key: Schema.String,
  defaults: Schema.Record(Schema.String, Schema.Unknown),
  committed: Schema.Boolean,
  pushed: Schema.Boolean,
  commitError: Schema.optionalKey(Schema.String),
  pushError: Schema.optionalKey(Schema.String),
});
export type SlubPromoteDefaultResult = typeof SlubPromoteDefaultResult.Type;
