import { CommandId, isHootiePilotThread, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as HootieReplyTokens from "../../../hootie/HootieReplyTokens.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { HootieToolkit } from "./tools.ts";

const denied = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

/**
 * Hootie's answer lands only when every check passes: an outside sign-in (never a thread's
 * agent) that the Hootie pilot names, a pilot thread, and the reply token that only the ask's
 * event carried. The orchestrator then refuses unknown, lapsed and already-answered asks.
 * Every refusal reads the same to a caller that is not the pilot's, so it learns nothing.
 */
export const layer = McpToolAccess.toLayer(HootieToolkit, {
  t3_hootie_answer: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const client = scope.client;
      const notAllowed = denied("Only Hootie may answer asks to Hootie.");
      if (scope.thread !== undefined || client === undefined || client.linked === true) {
        return yield* notAllowed;
      }
      if (client.access === "read-only") return yield* notAllowed;
      const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
        Effect.mapError(() => notAllowed),
      );
      const pilot = settings.hootiePilot;
      const conversation = settings.hootieConversation;
      const allowed =
        conversation?.threadId === input.threadId && !isHootiePilotThread(pilot, input.threadId)
          ? conversation.clientSessionId === client.sessionId
          : pilot.clientSessionIds.includes(client.sessionId) &&
            pilot.threadIds.includes(input.threadId);
      if (!allowed) return yield* notAllowed;
      const tokens = yield* HootieReplyTokens.HootieReplyTokens;
      if (!(yield* tokens.verify(input.threadId, input.askId, input.replyToken))) {
        return yield* denied("This reply token does not match the ask.");
      }
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const result = yield* orchestrator
        .dispatch({
          type: "thread.hootie.answer",
          // One command per ask: a retried answer replays instead of landing twice.
          commandId: CommandId.make(`hootie-answer:${input.threadId}:${input.askId}`),
          threadId: input.threadId,
          askId: input.askId,
          text: input.text,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "invalid_request",
                message: dispatchMessage(error),
              }),
          ),
        );
      return {
        threadId: input.threadId,
        askId: input.askId,
        status: result.replayed === true ? ("already_answered" as const) : ("answered" as const),
      };
    }),
  ),
});

const dispatchMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "cause" in error) {
    const cause = (error as { readonly cause: unknown }).cause;
    if (typeof cause === "string") return cause;
  }
  return "The answer could not be recorded.";
};
