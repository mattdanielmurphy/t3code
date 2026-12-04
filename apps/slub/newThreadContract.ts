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

const shortTitle = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 80);

export function newThreadTitle(parent: string, brief: string): string {
  const chain = /^(.*?) ([1-9]\d*) · /u.exec(parent);
  const name = shortTitle(chain?.[1] ?? parent) || "Thread";
  const number = chain === null ? 2 : Number(chain[2]) + 1;
  const heading = brief.split(/\r?\n/).find((line) => line.trim() !== "");
  const topic = shortTitle((heading ?? "Continue").replace(/^\s*#{1,6}\s*/, "")) || "Continue";
  return `${name} ${number} · ${topic}`;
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

export function newThreadBriefPrompt(focus: string, links: ReadonlyArray<string>): string {
  return [
    "Write only a short handoff brief for a new thread continuing this work. Do not perform any other work or start a thread yourself.",
    "Use 40–120 lines at most. Start with a one-line topic heading. Cover: what we're working on, what's done, what's next, what to keep in mind, and key files/commands. Preserve unresolved requests, decisions, constraints and verification gaps. Never include secrets.",
    "Include these earlier threads in the chain, keeping their links intact:",
    ...links,
    ...(focus ? [`Focus requested by the user (guides the brief):\n${focus}`] : []),
  ].join("\n\n");
}
