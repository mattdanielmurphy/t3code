import type {
  MessageId,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { speakableText } from "@t3tools/client-runtime/read-aloud";
import type { ReplyPhase } from "./threadVoice";

/** Keep the written reply intact. Markdown strips link destinations but can leave a URL as its label. */
export function spokenVoiceReply(markdown: string): string {
  const answer = speakableText(markdown).replace(
    /\b(?:[a-z][a-z0-9+.-]{0,31}:\/\/|www\.)[^\s<>"“”]+/gi,
    (address) => {
      let end = address.length;
      while (end > 0 && ".,!?;:…’'".includes(address.charAt(end - 1))) end--;
      // Keep a surrounding parenthesis, but not a balanced one in a URL such as /Title_(film).
      if (address.charAt(end - 1) === ")" && address.split(")").length > address.split("(").length)
        end--;
      return "the link in the thread" + address.slice(end);
    },
  );
  return answer.length <= 480
    ? answer
    : answer.slice(0, 460).replace(/\s+\S*$/, "") + ". More in the thread.";
}

export function voiceReply(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems">,
  thread: ScopedThreadRef,
  messageId: MessageId,
): { phase: ReplyPhase } | { reply: string } | { failed: true } | undefined {
  if (projection.thread.id !== thread.threadId) return;
  const run = projection.runs.findLast(
    (entry) => entry.threadId === thread.threadId && entry.userMessageId === messageId,
  );
  if (!run) return;
  switch (run.status) {
    case "queued":
      return { phase: "Queued" };
    case "waiting":
      return { phase: "Waiting for input" };
    case "starting":
    case "preparing":
    case "running":
      return { phase: "Thinking" };
    case "completed": {
      const reply = projection.turnItems.findLast(
        (item) =>
          item.type === "assistant_message" && item.runId === run.id && item.delivery !== "async",
      );
      if (reply?.type === "assistant_message" && reply.streaming) return;
      return { reply: reply?.type === "assistant_message" ? reply.text : "" };
    }
    default:
      return { failed: true };
  }
}
