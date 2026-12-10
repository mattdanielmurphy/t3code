import * as Schema from "effect/Schema";

export const QUESTION_SUBSCRIPTION_CHECK_TIMEOUT_MS = 6000;

export class SlubQuestionCheckError extends Schema.TaggedError<SlubQuestionCheckError>()(
  "SlubQuestionCheckError",
  { message: Schema.String },
) {}

/** The open questions (as the agent attached them) and the message typed instead of answering. */
export const SlubQuestionCheckInput = Schema.Struct({
  questions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.String,
      required: Schema.optional(Schema.Boolean),
      multiSelect: Schema.optional(Schema.Boolean),
      options: Schema.optional(
        Schema.Array(
          Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) }),
        ),
      ),
    }),
  ),
  /** The typed message; the server cuts a very long one. */
  draft: Schema.String,
});
export type SlubQuestionCheckInput = typeof SlubQuestionCheckInput.Type;

export const SlubQuestionCheckResult = Schema.Struct({
  verdicts: Schema.Array(
    Schema.Struct({
      questionId: Schema.String,
      verdict: Schema.Literals(["answered", "moot", "unanswered"]),
    }),
  ),
  /** Why the model could not judge, for the log; present means every verdict is "unanswered". */
  failure: Schema.optional(Schema.String),
});
export type SlubQuestionCheckResult = typeof SlubQuestionCheckResult.Type;
