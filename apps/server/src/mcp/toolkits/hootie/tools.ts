import {
  HOOTIE_ANSWER_MAX_LENGTH,
  MessageId,
  OrchestratorMcpFailure,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as HootieReplyTokens from "../../../hootie/HootieReplyTokens.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const HootieAnswerInput = Schema.Struct({
  threadId: ThreadId,
  askId: MessageId.annotate({ description: "The ask's `askId` from its event." }),
  replyToken: Schema.String.annotate({ description: "The ask's `replyToken` from its event." }),
  text: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(HOOTIE_ANSWER_MAX_LENGTH),
  ).annotate({ description: "Your answer, in Markdown. It shows under the ask as Hootie's." }),
});

export const HootieToolkit = Toolkit.make(
  Tool.make("t3_hootie_answer", {
    description:
      "Answer an ask the owner wrote to @Hootie in a Slub thread, which reached you as a `thread.hootie_addressed` event. The answer shows under that ask in the same thread and never starts the thread's agent. One answer per ask; a lapsed ask is refused.",
    parameters: HootieAnswerInput,
    success: Schema.Struct({
      threadId: ThreadId,
      askId: MessageId,
      status: Schema.Literals(["answered", "already_answered"]),
    }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      McpInvocationContext.McpInvocationContext,
      Orchestrator.OrchestratorV2,
      HootieReplyTokens.HootieReplyTokens,
      ServerSettings.ServerSettingsService,
    ],
  })
    .annotate(Tool.Title, "Answer an @Hootie ask")
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads),
);
