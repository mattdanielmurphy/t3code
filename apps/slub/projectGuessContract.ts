import * as Schema from "effect/Schema";

export class SlubProjectGuessError extends Schema.TaggedError<SlubProjectGuessError>()(
  "SlubProjectGuessError",
  { message: Schema.String },
) {}

/**
 * A draft that has no project yet: what has been written or attached so far. The server knows the
 * projects, so the caller sends only the draft and where the user just came from.
 */
export const SlubProjectGuessInput = Schema.Struct({
  /** The draft text, or the start of it; the server cuts it further. */
  text: Schema.String,
  /** Downscaled images as `data:image/...;base64,` URLs; at most two are used. */
  images: Schema.optional(Schema.Array(Schema.String)),
  /** The project the user was just working in, when the draft was started from one. */
  originProjectId: Schema.optional(Schema.String),
});
export type SlubProjectGuessInput = typeof SlubProjectGuessInput.Type;

export const SlubProjectGuessResult = Schema.Struct({
  /** The project the draft most likely belongs to; null when nothing fits well enough. */
  projectId: Schema.NullOr(Schema.String),
  /** 0 to 1. */
  confidence: Schema.Number,
  /** A few words; empty when there is no guess. */
  reason: Schema.String,
  /** Why there is no guess, for the log; absent when the model answered. */
  failure: Schema.optional(Schema.String),
});
export type SlubProjectGuessResult = typeof SlubProjectGuessResult.Type;
