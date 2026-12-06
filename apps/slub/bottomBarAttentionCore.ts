import { schemeLink } from "./asanaLinks.ts";

/** Bumped when the file's shape changes in a way the Bottom Bar must notice. */
export const ATTENTION_FILE_VERSION = 1;
export const ATTENTION_PREVIEW_CHARS = 200;

export type AttentionKind = "needs-you" | "reply";

/** One thread that wants Matt: a question or approval waiting, or a reply he has not seen. */
export interface AttentionItem {
  readonly threadId: string;
  readonly environmentId: string;
  readonly title: string;
  readonly kind: AttentionKind;
  /** The Bottom Bar's own status word: it picks the icon (! or ✓). */
  readonly word: "NEEDS-YOU" | "DONE" | "FAILED";
  /** Epoch milliseconds the thread began waiting or finished. */
  readonly since: number;
  readonly preview: string;
  /** `slubcode://` link that opens the thread in Slub Code. */
  readonly link: string;
}

/** What the decision reads from a thread shell, already reduced to plain values. */
export interface AttentionInput {
  readonly threadId: string;
  readonly title: string;
  readonly archived: boolean;
  readonly deleted: boolean;
  /** A provider-native or local subagent: its parent reports for it. */
  readonly subagent: boolean;
  /** Driven by another agent (delegated task): it may ask, but its replies go to its parent. */
  readonly delegated: boolean;
  readonly request: { readonly kind: string; readonly createdAtMs: number } | null;
  readonly questions: ReadonlyArray<string>;
  readonly status: string;
  readonly completedAtMs: number | null;
  readonly backgroundWake: boolean;
  /** Null for a thread that has never been opened: nothing is "new" in it. */
  readonly visitedAtMs: number | null;
  /** Settling says "done here": what was open before it no longer waits on the user. */
  readonly settledAtMs: number | null;
}

/** The routine "carry this into a new thread?" offer agents make on long threads; never a real wait. */
const LONG_THREAD_OFFER = /^this thread is (long|getting long)\b/i;

export function cleanPreview(text: string): string {
  const flat = text
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/^[\s>#*-]+/gm, "")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > ATTENTION_PREVIEW_CHARS
    ? `${flat.slice(0, ATTENTION_PREVIEW_CHARS - 1).trimEnd()}…`
    : flat;
}

/**
 * The Bottom Bar item for a thread, or null. Waiting beats replied. Open questions are dated by the
 * run that asked them, not when first seen: the bar's × remembers items by date across restarts.
 */
export function attentionOf(
  input: AttentionInput,
  context: {
    readonly environmentId: string;
    readonly now: number;
    readonly questionsSince: number | null;
    /** The assistant's last message, only read for a reply. */
    readonly replyText?: string;
  },
): AttentionItem | null {
  if (input.archived || input.deleted || input.subagent) return null;
  const base = {
    threadId: input.threadId,
    environmentId: context.environmentId,
    title: input.title.trim() === "" ? "A thread" : input.title.trim(),
    link: schemeLink({
      kind: "thread",
      environmentId: context.environmentId,
      threadId: input.threadId,
    }),
  };
  const settled = input.settledAtMs;
  const request =
    input.request !== null && (settled === null || input.request.createdAtMs > settled)
      ? input.request
      : null;
  // Open questions carry no time; they were asked when the latest run ended.
  const askedAt = input.completedAtMs ?? context.questionsSince ?? context.now;
  const questions =
    settled !== null && askedAt <= settled
      ? []
      : input.questions.filter((question) => !LONG_THREAD_OFFER.test(question.trim()));
  if (request !== null || questions.length > 0) {
    const preview =
      questions[0] !== undefined && questions[0].trim() !== ""
        ? cleanPreview(questions[0])
        : request?.kind === "user_input"
          ? "Waiting for your input"
          : "Waiting for your approval";
    return {
      ...base,
      kind: "needs-you",
      word: "NEEDS-YOU",
      since: request?.createdAtMs ?? askedAt,
      preview,
    };
  }
  if (input.delegated || input.backgroundWake) return null;
  if (input.status !== "completed" && input.status !== "failed") return null;
  if (input.completedAtMs === null || input.visitedAtMs === null) return null;
  if (input.completedAtMs <= input.visitedAtMs) return null;
  if (settled !== null && input.completedAtMs <= settled) return null;
  return {
    ...base,
    kind: "reply",
    word: input.status === "failed" ? "FAILED" : "DONE",
    since: input.completedAtMs,
    preview: cleanPreview(context.replyText ?? ""),
  };
}

/** Stable text, so an unchanged list never rewrites the file the Bottom Bar is watching. */
export function serializeAttention(items: Iterable<AttentionItem>): string {
  const sorted = [...items].toSorted(
    (a, b) => a.since - b.since || a.threadId.localeCompare(b.threadId),
  );
  return `${JSON.stringify({ version: ATTENTION_FILE_VERSION, items: sorted }, null, 1)}\n`;
}
