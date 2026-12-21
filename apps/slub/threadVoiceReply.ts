import type {
  MessageId,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { speakableText, speechChunks } from "@t3tools/client-runtime/read-aloud";
import type { ReplyPhase } from "./threadVoice";

/** Keep the written reply intact. Markdown strips link destinations but can leave a URL as its label. */
export function spokenVoiceReply(markdown: string): string {
  return speakableText(markdown).replace(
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
}

// A steer can join the original run instead of getting a new one.
function runForMessage(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
  thread: ScopedThreadRef,
  messageId: MessageId,
) {
  const own = projection.runs.findLast(
    (entry) => entry.threadId === thread.threadId && entry.userMessageId === messageId,
  );
  if (own) return own;
  const steer = projection.turnItems.findLast(
    (item) =>
      item.type === "user_message" &&
      item.threadId === thread.threadId &&
      item.messageId === messageId,
  );
  return (
    steer &&
    projection.runs.find((entry) => entry.threadId === thread.threadId && entry.id === steer.runId)
  );
}

export function voiceReply(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems">,
  thread: ScopedThreadRef,
  messageId: MessageId,
): { phase: ReplyPhase } | { reply: string } | { failed: true } | undefined {
  if (projection.thread.id !== thread.threadId) return;
  const run = runForMessage(projection, thread, messageId);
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

/** Emits complete paragraphs while a message streams, then the remaining text on completion. */
export class VoiceReplyPieces {
  private readonly emitted = new Map<MessageId, string>();
  // Joining a running turn starts at the current text, even during microphone setup.
  constructor(existing: OrchestrationV2ThreadProjection["turnItems"] = []) {
    for (const item of existing) {
      if (item.type === "assistant_message") this.emitted.set(item.messageId, item.text);
    }
  }

  read(
    projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems">,
    target: ScopedThreadRef,
    id: MessageId,
  ) {
    const state = voiceReply(projection, target, id);
    const pieces: string[] = [];
    if (!state || "failed" in state) return { state, pieces };
    const run = runForMessage(projection, target, id);
    for (const item of projection.turnItems) {
      if (item.type !== "assistant_message" || item.runId !== run?.id || item.delivery === "async")
        continue;
      const previous = this.emitted.get(item.messageId) ?? "";
      if (!item.text.startsWith(previous)) continue;
      const end = item.streaming ? item.text.lastIndexOf("\n\n") + 2 : item.text.length;
      if (item.streaming && (end < 2 || /(?:```|~~~)/.test(item.text.slice(0, end)))) continue;
      if (end <= previous.length) continue;
      this.emitted.set(item.messageId, item.text.slice(0, end));
      const spoken = spokenVoiceReply(item.text.slice(previous.length, end));
      for (const chunk of speechChunks(spoken)) pieces.push(chunk.text);
    }
    return { state, pieces };
  }
}
