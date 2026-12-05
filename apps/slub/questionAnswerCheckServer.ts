import * as Effect from "effect/Effect";
import type * as ServerSettings from "../server/src/serverSettings.ts";
import { makeClassifierKeyReader } from "./classifierKeysServer.ts";
import { checkQuestionAnswers } from "./questionAnswerCheck.ts";
import type {
  SlubQuestionCheckInput,
  SlubQuestionCheckResult,
} from "./questionAnswerCheckContract.ts";

/**
 * The websocket method: does the typed message already answer the open questions? Needs only the
 * server settings (for the Groq or OpenRouter key saved for dictation), so the handler passes them
 * in and no service or layer is added. Never fails: a model or key problem is a `failure` result,
 * which the composer treats as "unchecked".
 */
export const slubQuestionCheckEffect = Effect.fn("slubQuestionCheckEffect")(function* (
  input: SlubQuestionCheckInput,
  settings: ServerSettings.ServerSettingsService["Service"],
) {
  const readKeys = yield* makeClassifierKeyReader(settings);
  const keys = yield* readKeys();
  const check = yield* Effect.promise(() =>
    checkQuestionAnswers({
      questions: input.questions,
      draft: input.draft,
      keys: async () => keys,
    }),
  );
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
