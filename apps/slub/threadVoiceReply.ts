import type {
  MessageId,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type { ReplyPhase } from "./threadVoice";
import { speakableText } from "@t3tools/client-runtime/read-aloud";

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

export function followVoiceReply(
  target: ScopedThreadRef,
  id: MessageId,
  signal: AbortSignal,
  phase: (value: ReplyPhase) => void,
  source: {
    read(): Parameters<typeof voiceReply>[0] | undefined;
    subscribe(inspect: () => void): () => void;
  },
) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      unsubscribe();
      reject(signal.reason);
    };
    const inspect = () => {
      const projection = source.read();
      const result = projection && voiceReply(projection, target, id);
      if (!result) return;
      if ("phase" in result) return phase(result.phase);
      unsubscribe();
      signal.removeEventListener("abort", abort);
      if ("failed" in result) return reject(new Error("Turn failed"));
      const answer = speakableText(result.reply);
      // Keep spoken answers brief. The complete response stays in the conversation.
      resolve(
        answer.length <= 480
          ? answer
          : answer.slice(0, 460).replace(/\s+\S*$/, "") + ". More in the thread.",
      );
    };
    const unsubscribe = source.subscribe(inspect);
    signal.addEventListener("abort", abort, { once: true });
    inspect();
  });
}
