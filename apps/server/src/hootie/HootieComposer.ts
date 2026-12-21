import {
  isHootiePilotThread,
  type OrchestrationV2Command,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Result from "effect/Result";

/** Map an authenticated owner composer send before attachment claims or provider dispatch. */
export function routeHootieComposer(
  command: OrchestrationV2Command,
  settings: Pick<ServerSettings, "hootieConversation" | "hootiePilot">,
  owner: boolean,
): Result.Result<OrchestrationV2Command, string> {
  if (command.type !== "message.dispatch" && command.type !== "thread.hootie.ask") {
    return Result.succeed(command);
  }
  const dedicated =
    settings.hootieConversation?.threadId === command.threadId &&
    !isHootiePilotThread(settings.hootiePilot, command.threadId);
  if (dedicated && !owner)
    return Result.fail("Only owner clients may send to this Hootie conversation.");
  if (command.type === "thread.hootie.ask") {
    return dedicated === (command.conversation === true) &&
      (dedicated || isHootiePilotThread(settings.hootiePilot, command.threadId))
      ? Result.succeed(command)
      : Result.fail("Hootie isn't on for this thread.");
  }
  if (!dedicated) return Result.succeed(command);
  if (
  if (command.requireImmediateDelivery) {
    return Result.fail("Edits cannot be delivered immediately in the Hootie conversation.");
  }
    command.attachments.length > 0 ||
    (command.context?.records.length ?? 0) > 0 ||
    command.context?.guest !== undefined ||
    command.guestMessageId !== undefined ||
    command.notification !== undefined ||
    command.scheduledTaskId !== undefined ||
    command.senderThreadId !== undefined ||
    command.linkedSender !== undefined ||
    command.delegatedCompletion !== undefined ||
    command.sourcePlanRef !== undefined
  ) {
    return Result.fail("Hootie takes text only. Remove the attachments and context, then send.");
  }
  return Result.succeed({
    type: "thread.hootie.ask",
    commandId: command.commandId,
    threadId: command.threadId,
    askId: command.messageId,
    conversation: true,
    text: command.text,
  });
}
