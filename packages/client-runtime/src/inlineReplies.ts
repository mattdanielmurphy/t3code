import type { ThreadQuestion } from "@t3tools/contracts";

/**
 * Inline replies: questions are answered inside the agent message that asked them, and any
 * paragraph of an agent message can get a quick reaction. Answers and reactions collect into one
 * pending reply that the next Send carries; every client (web, desktop, iPhone) shares this model.
 */

export type ParagraphReactionKind = "up" | "down" | "why" | "comment";

export interface ParagraphReaction {
  readonly messageId: string;
  readonly paragraphIndex: number;
  /** The paragraph as the agent wrote it, so the agent can see what the reaction is about. */
  readonly paragraph: string;
  readonly kind: ParagraphReactionKind;
  /** Only for `comment`; ignored otherwise. */
  readonly comment: string;
}

const FENCE = /^\s{0,3}(```|~~~)/;

/**
 * Splits agent Markdown into the paragraphs a reaction can target: blocks separated by blank
 * lines, with fenced code kept whole. Indices are stable for the same text.
 */
export function splitParagraphs(markdown: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = current.join("\n").trim();
    if (text) blocks.push(text);
    current = [];
  };
  for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
    const fenceMatch = FENCE.exec(line);
    if (fence !== null) {
      current.push(line);
      if (fenceMatch && fenceMatch[1] === fence) {
        fence = null;
        flush();
      }
      continue;
    }
    if (fenceMatch) {
      flush();
      fence = fenceMatch[1]!;
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

const EXCERPT_LIMIT = 280;

/** A one-paragraph quote, trimmed so a long paragraph doesn't swamp the reply. */
export function paragraphExcerpt(paragraph: string): string {
  const flat = paragraph.replace(/\s+/g, " ").trim();
  if (flat.length <= EXCERPT_LIMIT) return flat;
  const cut = flat.slice(0, EXCERPT_LIMIT);
  const space = cut.lastIndexOf(" ");
  return `${(space > EXCERPT_LIMIT * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const REACTION_TEXT: Record<Exclude<ParagraphReactionKind, "comment">, string> = {
  up: "👍",
  down: "👎",
  why: "Why?",
};

function reactionIsSendable(reaction: ParagraphReaction): boolean {
  return reaction.kind !== "comment" || reaction.comment.trim().length > 0;
}

/** The `## Reactions` section a send carries: each reacted paragraph quoted, then the reaction. */
export function formatReactionsSection(reactions: readonly ParagraphReaction[]): string {
  const sendable = reactions.filter(reactionIsSendable);
  if (sendable.length === 0) return "";
  const parts = sendable.map((reaction) => {
    const value =
      reaction.kind === "comment" ? reaction.comment.trim() : REACTION_TEXT[reaction.kind];
    return `> ${paragraphExcerpt(reaction.paragraph)}\n\n${value}`;
  });
  return `## Reactions\n\n${parts.join("\n\n")}`;
}

/** The message text for a send: what the user typed, then their reactions. */
export function composeInlineReplyText(
  prompt: string,
  reactions: readonly ParagraphReaction[],
): string {
  const section = formatReactionsSection(reactions);
  if (!section) return prompt;
  const typed = prompt.trim();
  return typed ? `${typed}\n\n${section}` : section;
}

export interface AnchorableMessage {
  readonly id: string;
  readonly role: string;
  readonly runId?: string | null | undefined;
}

export interface AnchoredQuestions {
  /** Questions to show inside an agent message, keyed by that message's id. */
  readonly byMessageId: ReadonlyMap<string, readonly ThreadQuestion[]>;
  /** Questions whose asking message isn't on screen yet; shown after the newest message. */
  readonly trailing: readonly ThreadQuestion[];
}

/**
 * Places each open question in the agent message that asked it: the last agent message of the
 * run that asked it. A question from an older server (no run) goes in the newest agent message.
 * A question whose run has no agent message yet trails the thread until one arrives.
 */
export function anchorQuestions(
  messages: readonly AnchorableMessage[],
  questions: readonly ThreadQuestion[],
): AnchoredQuestions {
  const lastByRun = new Map<string, string>();
  let lastAssistant: string | null = null;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    lastAssistant = message.id;
    if (message.runId) lastByRun.set(message.runId, message.id);
  }
  const byMessageId = new Map<string, ThreadQuestion[]>();
  const trailing: ThreadQuestion[] = [];
  for (const question of questions) {
    const target = question.askedInRunId
      ? (lastByRun.get(question.askedInRunId) ?? null)
      : lastAssistant;
    if (target === null) {
      trailing.push(question);
      continue;
    }
    const list = byMessageId.get(target);
    if (list) list.push(question);
    else byMessageId.set(target, [question]);
  }
  return { byMessageId, trailing };
}
