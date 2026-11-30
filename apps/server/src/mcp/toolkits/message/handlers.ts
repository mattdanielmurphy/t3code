import * as Effect from "effect/Effect";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { MessageToolkit } from "./tools.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadQuestions from "../../../orchestration-v2/ThreadQuestions.ts";

const handlers = {
  t3_ask_questions: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "t3_ask_questions");
      const questions = yield* ThreadQuestions.ThreadQuestions;
      return yield* questions.ask(caller.thread.threadId, input);
    }),
  ),
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.succeed({
      sentMessage: input.message,
      message: "Shown to the user. Don't repeat it.",
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
