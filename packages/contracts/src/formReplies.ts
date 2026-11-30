import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));
const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));

export const ThreadQuestion = Schema.Struct({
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
  questions: Schema.Array(ThreadQuestion).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type ThreadQuestionsInput = typeof ThreadQuestionsInput.Type;

export function questionHasAnswer(answer: ThreadQuestionAnswer | undefined): boolean {
  return (
    answer !== undefined &&
    (answer.skipped || answer.selections.length > 0 || answer.text.trim().length > 0)
  );
}
