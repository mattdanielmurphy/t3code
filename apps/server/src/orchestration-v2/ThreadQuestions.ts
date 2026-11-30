import {
  CommandId,
  OrchestratorMcpFailure,
  type ThreadId,
  type ThreadQuestionsInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ThreadManagementService from "./ThreadManagementService.ts";

export class ThreadQuestions extends Context.Service<
  ThreadQuestions,
  {
    readonly ask: (
      threadId: ThreadId,
      input: ThreadQuestionsInput,
    ) => Effect.Effect<{ readonly questionIds: readonly string[] }, OrchestratorMcpFailure>;
  }
>()("t3/orchestration-v2/ThreadQuestions") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const ask = Effect.fn("ThreadQuestions.ask")(function* (
    threadId: ThreadId,
    input: ThreadQuestionsInput,
  ) {
    // Receipts dedupe by command id, so a reused question id must still get a fresh command.
    const uuid = yield* random.uuidV4().pipe(Effect.orDie);
    yield* threads
      .dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`questions:${threadId}:${uuid}`),
        threadId,
        addQuestions: input.questions,
      })
      .pipe(
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "Could not attach questions. Use unique question ids and keep at most 48 questions open.",
            }),
        ),
      );
    return { questionIds: input.questions.map((question) => question.id) };
  });
  return ThreadQuestions.of({ ask });
});

export const layer = Layer.effect(ThreadQuestions, make);
