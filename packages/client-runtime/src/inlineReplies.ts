import { questionRunStamp, type ThreadQuestion } from "@t3tools/contracts";

/**
 * Inline replies: questions are answered inside the agent message that asked them, and any
 * paragraph of an agent message can get a quick reaction. Answers and reactions collect into one
 * pending reply that the next Send carries; every client (web, desktop, iPhone) shares this model.
 */

/** Comment is the main one; Disagree and Why? are one-tap shortcuts for the commonest comments. */
export type ParagraphReactionKind = "comment" | "down" | "why";

export const WHOLE_MESSAGE_REACTION_INDEX = -1;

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

interface ParagraphSpan {
  /** First line of the paragraph. */
  readonly start: number;
  /** One past its last line. */
  readonly end: number;
}

/** Line ranges of the blocks `splitParagraphs` returns, in the same order. */
function paragraphSpans(lines: readonly string[]): ParagraphSpan[] {
  const spans: ParagraphSpan[] = [];
  let start = -1;
  let fence: string | null = null;
  const flush = (end: number) => {
    if (start >= 0 && lines.slice(start, end).some((line) => line.trim() !== ""))
      spans.push({ start, end });
    start = -1;
  };
  for (const [index, line] of lines.entries()) {
    const fenceMatch = FENCE.exec(line);
    if (fence !== null) {
      if (fenceMatch && fenceMatch[1] === fence) {
        fence = null;
        flush(index + 1);
      }
      continue;
    }
    if (fenceMatch) {
      flush(index);
      fence = fenceMatch[1]!;
      start = index;
      continue;
    }
    if (line.trim() === "") {
      flush(index);
      continue;
    }
    if (start < 0) start = index;
  }
  flush(lines.length);
  return spans;
}

const linesOf = (markdown: string) => markdown.replaceAll("\r\n", "\n").split("\n");

/**
 * Splits agent Markdown into the paragraphs a reaction can target: blocks separated by blank
 * lines, with fenced code kept whole. Indices are stable for the same text.
 */
export function splitParagraphs(markdown: string): string[] {
  const lines = linesOf(markdown);
  return paragraphSpans(lines).map((span) => lines.slice(span.start, span.end).join("\n").trim());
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
  down: "👎 I disagree.",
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
    const excerpt = paragraphExcerpt(reaction.paragraph);
    const quote =
      reaction.paragraphIndex === WHOLE_MESSAGE_REACTION_INDEX
        ? `Whole message (message ID: ${reaction.messageId})${excerpt ? `\n> ${excerpt}` : ""}`
        : `> ${excerpt}`;
    return `${quote}\n\n${value}`;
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
    // Questions store a shortened stamp for long run ids; keep the full id for older stamps.
    if (message.runId) {
      lastByRun.set(message.runId, message.id);
      lastByRun.set(questionRunStamp(message.runId), message.id);
    }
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

const STOP_WORDS = new Set(
  "about above after again also another because been before being below between both could does doing during each from further have having here into itself just like make more most once only other over same should some such than that their them then there these they this those through under until very were what when where which while will with would your yours".split(
    " ",
  ),
);

const normalized = (text: string) =>
  text
    .toLowerCase()
    .replace(/[`*_~#>|[\]()!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const keyWords = (text: string) =>
  new Set(
    normalized(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 4 && !STOP_WORDS.has(word)),
  );

/**
 * Which paragraph a question belongs after: the one holding the words the agent quoted in
 * `after`, or else the one sharing the most key words with the question. Null when neither finds
 * a clear match, so the question goes at the end of the message.
 */
function paragraphForQuestion(paragraphs: readonly string[], question: ThreadQuestion) {
  const quote = question.after ? normalized(question.after) : "";
  if (quote) {
    const found = paragraphs.findIndex((paragraph) => normalized(paragraph).includes(quote));
    if (found >= 0) return found;
  }
  const asked = keyWords(question.text);
  if (asked.size === 0) return null;
  let best: { index: number; shared: number } | null = null;
  for (const [index, paragraph] of paragraphs.entries()) {
    const words = keyWords(paragraph);
    let shared = 0;
    for (const word of asked) if (words.has(word)) shared += 1;
    if (shared > (best?.shared ?? 0)) best = { index, shared };
  }
  return best && best.shared >= Math.min(2, asked.size) && best.shared / asked.size >= 0.3
    ? best.index
    : null;
}

interface MessageChunk {
  /** A run of the message's own Markdown, cut only between paragraphs. */
  readonly markdown: string;
  /** Questions to show right after this run. */
  readonly questions: readonly ThreadQuestion[];
}

/**
 * Cuts an agent message into runs with its questions in between, so each question sits right
 * under the paragraph it's about and you can answer it as you read. A cut never lands before an
 * indented continuation line (it would turn into a code block), so such questions wait for the
 * next top-level paragraph. Questions with no clear paragraph go at the end.
 */
export function placeQuestionsInMessage(
  markdown: string,
  questions: readonly ThreadQuestion[],
): MessageChunk[] {
  const lines = linesOf(markdown);
  const spans = paragraphSpans(lines);
  const paragraphs = spans.map((span) => lines.slice(span.start, span.end).join("\n"));
  const after = new Map<number, ThreadQuestion[]>();
  const last = spans.length - 1;
  for (const question of questions) {
    let index = paragraphForQuestion(paragraphs, question) ?? last;
    while (index < last && /^\s/.test(lines[spans[index + 1]!.start]!)) index += 1;
    const list = after.get(index);
    if (list) list.push(question);
    else after.set(index, [question]);
  }
  const chunks: MessageChunk[] = [];
  let from = 0;
  for (const index of spans.keys()) {
    const asked = after.get(index);
    if (!asked && index !== last) continue;
    const to = index === last ? lines.length : spans[index + 1]!.start;
    chunks.push({ markdown: lines.slice(from, to).join("\n").trim(), questions: asked ?? [] });
    from = to;
  }
  if (spans.length === 0)
    chunks.push({ markdown: markdown.trim(), questions: after.get(-1) ?? [] });
  return chunks;
}
