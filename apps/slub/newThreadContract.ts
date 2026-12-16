import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export class SlubNewThreadError extends Schema.TaggedError<SlubNewThreadError>()(
  "SlubNewThreadError",
  { message: Schema.String },
) {}

export const SlubNewThreadInput = Schema.Struct({
  threadId: Schema.String,
  focus: Schema.optional(Schema.String),
});
export type SlubNewThreadInput = typeof SlubNewThreadInput.Type;

export const SlubNewThreadResult = Schema.Struct({
  threadId: Schema.String,
  parentThreadId: Schema.String,
  title: Schema.String,
  path: Schema.Literals(["agent", "history"]),
  reason: Schema.NullOr(Schema.String),
});
export type SlubNewThreadResult = typeof SlubNewThreadResult.Type;

export function parseNewThreadCommand(text: string): { focus: string } | null {
  const match = /^\/new(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match === null ? null : { focus: match[1]?.trim() ?? "" };
}

/** Only the server's /new command marks a prompt. Pasting its text is an ordinary turn. */
export function handoffMessageId(threadId: string, commandId: string): string {
  return `slub-new:${threadId}:${commandId}`;
}

/** Share the warm and cold server's validation and never save an extra transcript. */
export function readHandoffBrief(
  threadId: string,
  runId: string,
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): string | null {
  const lines: string[] = [];
  for (const item of items) {
    if (item.type !== "assistant_message" || item.threadId !== threadId || item.runId !== runId)
      continue;
    if (item.streaming || !item.text?.trim()) return null;
    lines.push(item.text);
  }
  const brief = lines.join("\n\n").trim();
  return brief && brief.split("\n").length <= 120 ? brief : null;
}

/** What the fresh session reads before the user's next message. */
export function handoffSeedText(threadId: string, brief: string): string {
  return [
    "The previous agent session on this thread was retired with /new. You are a fresh session continuing the same conversation with the same user. Start from this handoff brief, written by the previous session.",
    brief.trim(),
    `The full earlier history is available with t3_thread_read on thread ${threadId}. Read it only if the request needs detail the brief leaves out.`,
  ].join("\n\n");
}

export function newThreadPath(input: {
  readonly busy: boolean;
  readonly pendingRequest: boolean;
  readonly runnable: boolean;
}): { path: "agent" | "history"; reason: string | null } {
  if (input.pendingRequest) return { path: "history", reason: "pending-request" };
  if (input.busy) return { path: "history", reason: "busy" };
  if (!input.runnable) return { path: "history", reason: "provider-unavailable" };
  return { path: "agent", reason: null };
}

/** The brief request's first line; clients fold the turn it starts. */
export const HANDOFF_PROMPT_PREFIX =
  "Write only a short handoff brief for a fresh agent session that will continue this thread.";

export function isHandoffPrompt(text: string): boolean {
  return text.startsWith(HANDOFF_PROMPT_PREFIX);
}

export function newThreadBriefPrompt(focus: string, links: ReadonlyArray<string>): string {
  return [
    `${HANDOFF_PROMPT_PREFIX} Do not perform any other work or start a thread yourself.`,
    "Use 40–120 lines at most. Start with a one-line topic heading. Cover: what we're working on, what's done, what's next, what to keep in mind, and key files/commands. Preserve unresolved requests, decisions, constraints and verification gaps. Never include secrets.",
    "Include these earlier threads in the chain, keeping their links intact:",
    ...links,
    ...(focus ? [`Focus requested by the user (guides the brief):\n${focus}`] : []),
  ].join("\n\n");
}
