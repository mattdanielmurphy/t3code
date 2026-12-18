import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));
const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
/**
 * Run ids embed their thread's id, URL-encoded, so a launched thread's (`mcp:launch:<64 hex>`)
 * run id passes 100 characters from its tenth run. Under the question-id cap every later question
 * was refused (2026-12-18), so the stamp has its own, roomier limit.
 */
const AskedInRunId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096));

/** Clients built before 2026-12-18 refuse the whole thread list if any stamp is longer. */
const COMPATIBLE_RUN_STAMP_LENGTH = 100;

/**
 * What a question stores as `askedInRunId` for the run that asked it. Run ids end in
 * `:ordinal:<n>`, so their last 100 characters still tell one thread's runs apart, and older
 * clients keep reading the thread list. Match a message's run with `questionRunStamp(runId)`.
 */
export function questionRunStamp(runId: string): string {
  return runId.length <= COMPATIBLE_RUN_STAMP_LENGTH
    ? runId
    : runId.slice(-COMPATIBLE_RUN_STAMP_LENGTH);
}

const AskedThreadQuestionFields = {
  id: Id,
  text: Text,
  options: Schema.optional(
    Schema.Array(Schema.Struct({ label: Text, description: Schema.optional(Text) })).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(4),
    ),
  ),
  multiSelect: Schema.optional(Schema.Boolean),
  required: Schema.optional(Schema.Boolean),
  /**
   * A few exact words from the paragraph of your message this question is about. The question
   * shows right under that paragraph, so the user answers it while reading.
   */
  after: Schema.optional(
    Text.annotate({
      description:
        "A few exact words from the paragraph of your reply this question is about; the question shows right under that paragraph. Omit to let it be placed automatically.",
    }),
  ),
};

/** A question as an agent asks it. */
export const AskedThreadQuestion = Schema.Struct(AskedThreadQuestionFields);

export const ThreadQuestion = Schema.Struct({
  ...AskedThreadQuestionFields,
  /**
   * The run that asked the question, stamped by the server so clients can show it inside the
   * agent message that asked it. Absent on questions from older servers.
   */
  askedInRunId: Schema.optional(AskedInRunId),
});
export type ThreadQuestion = typeof ThreadQuestion.Type;

export const ThreadQuestionAnswer = Schema.Struct({
  questionId: Id,
  selections: Schema.Array(Text).check(Schema.isMaxLength(4)),
  text: Schema.String.check(Schema.isMaxLength(4000)),
  skipped: Schema.Boolean,
});
export type ThreadQuestionAnswer = typeof ThreadQuestionAnswer.Type;

export const ThreadQuestionsInput = Schema.Struct({
  questions: Schema.Array(AskedThreadQuestion).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type ThreadQuestionsInput = typeof ThreadQuestionsInput.Type;

export function questionHasAnswer(answer: ThreadQuestionAnswer | undefined): boolean {
  return (
    answer !== undefined &&
    (answer.skipped || answer.selections.length > 0 || answer.text.trim().length > 0)
  );
}
