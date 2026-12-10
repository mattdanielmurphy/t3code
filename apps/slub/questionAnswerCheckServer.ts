import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  buildQuestionCheckPrompt,
  QUESTION_ANSWER_CHECK_SYSTEM,
  type QuestionAnswerCheck,
} from "./questionAnswerCheck.ts";
import {
  QUESTION_SUBSCRIPTION_CHECK_TIMEOUT_MS,
  type SlubQuestionCheckInput,
  type SlubQuestionCheckResult,
} from "./questionAnswerCheckContract.ts";
import { makeSubscriptionClassifier } from "./subscriptionClassifier.ts";

const QuestionOutput = Schema.Struct({
  verdicts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      verdict: Schema.Literals(["answered", "moot", "unanswered"]),
    }),
  ),
});

export const slubQuestionCheckEffect = Effect.fn("slubQuestionCheckEffect")(function* (
  input: SlubQuestionCheckInput,
) {
  const unchecked = (failure: string): QuestionAnswerCheck => ({
    verdicts: input.questions.map(({ id }) => ({ questionId: id, verdict: "unanswered" })),
    failure,
  });
  if (input.draft.trim() === "" || input.questions.length === 0)
    return unchecked("nothing to check");
  const classify = yield* makeSubscriptionClassifier();
  const response = yield* classify({
    system: QUESTION_ANSWER_CHECK_SYSTEM,
    content: buildQuestionCheckPrompt(input.questions, input.draft),
    schema: QuestionOutput,
    timeoutMs: QUESTION_SUBSCRIPTION_CHECK_TIMEOUT_MS,
  });
  const check: QuestionAnswerCheck =
    "failure" in response
      ? unchecked(response.failure)
      : {
          verdicts: input.questions.map(({ id }) => ({
            questionId: id,
            verdict:
              response.value.verdicts.find((entry) => entry.id === id)?.verdict ?? "unanswered",
          })),
        };
  yield* Effect.logInfo("Question answer check").pipe(
    Effect.annotateLogs({
      questions: input.questions.length,
      verdicts: check.verdicts.map((entry) => entry.verdict).join(","),
      ...(check.failure === undefined ? {} : { failure: check.failure }),
    }),
  );
  return {
    verdicts: check.verdicts.map(({ questionId, verdict }) => ({ questionId, verdict })),
    ...(check.failure === undefined ? {} : { failure: check.failure }),
  } satisfies SlubQuestionCheckResult;
});
