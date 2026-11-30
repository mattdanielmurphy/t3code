import {
  CommandId,
  OrchestratorMcpFailure,
  type ThreadId,
  type ThreadQuestionsInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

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
  const ask = Effect.fn("ThreadQuestions.ask")(function* (
    threadId: ThreadId,
    input: ThreadQuestionsInput,
  ) {
    yield* threads
      .dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(
          `questions:${[threadId, ...input.questions.map((question) => question.id).sort()].map((id) => `${id.length}:${id}`).join("")}`,
        ),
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
