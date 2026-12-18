import {
  CommandId,
  OrchestratorMcpFailure,
  type ThreadId,
  type ThreadQuestionsInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ThreadQuestionRejectedError } from "./formReplies.ts";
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

const isQuestionRejection = Schema.is(ThreadQuestionRejectedError);

/** Dispatch errors wrap the reason in `cause`; the innermost one says what actually went wrong. */
function innermostCause(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 8; depth += 1) {
    const cause =
      typeof current === "object" && current !== null && "cause" in current
        ? current.cause
        : undefined;
    if (cause === undefined || cause === null) return current;
    current = cause;
  }
  return current;
}

/**
 * Tells the agent why a reply-form change failed, so it can act on it. One catch-all message hid
 * a server-side validation failure behind advice about ids and the open-question limit (2026-12-18).
 */
export function questionFailure(action: "attach" | "clear", error: unknown) {
  const cause = innermostCause(error);
  if (isQuestionRejection(cause)) {
    return new OrchestratorMcpFailure({ code: "invalid_request", message: cause.message });
  }
  const detail = (cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "")
    .replace(/\s+/g, " ")
    .trim();
  return new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `Could not ${action} the reply-form questions because the server refused the change${
      detail ? `: ${detail.length > 500 ? `${detail.slice(0, 500)}…` : detail}` : "."
    } This is not caused by the question ids or how many are open.`,
  });
}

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
        Effect.tapError((error) =>
          Effect.logWarning("Could not attach reply-form questions", { threadId, error }),
        ),
        Effect.mapError((error) => questionFailure("attach", error)),
      );
    return { questionIds: input.questions.map((question) => question.id) };
  });
  return ThreadQuestions.of({ ask });
});

export const layer = Layer.effect(ThreadQuestions, make);
