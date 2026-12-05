import { normalizeSearchQuery } from "@t3tools/shared/searchRanking";

/** A thread gets a card once this many turns have finished. */
export const AUTO_ATTACH_MIN_TURNS = 3;

/** The section a created card goes into; the first section when there is no such one. */
export const PREFERRED_SECTION = "In progress";

/** Words shared between a thread title and a card name before the card counts as the same work. */
const MIN_PREFIX_TOKENS = 3;
const MIN_OVERLAP = 0.85;

const tokens = (text: string): string[] =>
  normalizeSearchQuery(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "");

/**
 * How strongly a card name matches a thread title, 0 to 1. Identical names score 1, a name that
 * starts the other (at a word, with enough words) 0.95, otherwise the share of words in common.
 * Weak matches are not worth a wrong link, so callers apply a high threshold.
 */
export function titleMatchScore(title: string, cardName: string): number {
  const a = tokens(title);
  const b = tokens(cardName);
  if (a.length === 0 || b.length === 0) return 0;
  if (a.join(" ") === b.join(" ")) return 1;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= MIN_PREFIX_TOKENS && short.every((word, index) => long[index] === word)) {
    return 0.95;
  }
  const inLong = new Set(long);
  const shared = new Set(short.filter((word) => inLong.has(word))).size;
  const union = new Set([...short, ...long]).size;
  return shared / union;
}

export type CardCandidate = { readonly gid: string; readonly name: string };

/**
 * The open card that is this thread's work, or null. Exact names win, then prefixes, then a high
 * word overlap; two different cards tied below an exact match is a guess, so it matches nothing.
 */
export function pickMatchingCard<T extends CardCandidate>(
  title: string,
  cards: readonly T[],
): T | null {
  let best: T | null = null;
  let bestScore = 0;
  let tied = false;
  for (const card of cards) {
    const score = titleMatchScore(title, card.name);
    if (score > bestScore) {
      best = card;
      bestScore = score;
      tied = false;
    } else if (score === bestScore && score > 0) {
      tied = true;
    }
  }
  if (best === null || bestScore < MIN_OVERLAP) return null;
  return tied && bestScore < 1 ? null : best;
}

export type AutoAttachFacts = {
  readonly relationshipToParent: "fork" | "subagent" | null;
  readonly sideChat: boolean;
  readonly workflowStep: boolean;
  readonly delegated: boolean;
  readonly completedTurns: number;
  readonly hasRecord: boolean;
  readonly hasBoard: boolean;
  readonly hasToken: boolean;
  readonly enabled: boolean;
};

export type AutoAttachSkip =
  | "off"
  | "no-token"
  | "no-board"
  | "not-top-level"
  | "too-early"
  | "already-decided";

/** Whether a thread should get a card now, and when not, why. Cheap checks first. */
export function autoAttachSkip(facts: AutoAttachFacts): AutoAttachSkip | null {
  if (!facts.enabled) return "off";
  if (
    facts.relationshipToParent !== null ||
    facts.sideChat ||
    facts.workflowStep ||
    facts.delegated
  ) {
    return "not-top-level";
  }
  if (facts.completedTurns < AUTO_ATTACH_MIN_TURNS) return "too-early";
  if (facts.hasRecord) return "already-decided";
  if (!facts.hasBoard) return "no-board";
  if (!facts.hasToken) return "no-token";
  return null;
}

const DESCRIPTION_LINE_LIMIT = 200;

const clip = (line: string) =>
  line.length <= DESCRIPTION_LINE_LIMIT ? line : `${line.slice(0, DESCRIPTION_LINE_LIMIT - 1)}…`;

/** Two lines about the work: the thread summary when there is one, else the title. */
export function cardDescription(summary: string | null, title: string): string {
  const lines = (summary ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter((line) => line !== "")
    .slice(0, 2);
  return (lines.length > 0 ? lines : [title.trim()]).map(clip).join("\n");
}

/** The card notes: description, then who owns it and how to open it. */
export function buildCardNotes(input: {
  readonly description: string;
  readonly title: string;
  readonly openLink: string;
}): string {
  const description = escapeXml(input.description);
  const link = `<a href="${escapeXml(input.openLink)}">▶ Open in Slub Code</a>`;
  return `<body>${description}\n\n<strong>${escapeXml(input.title)}</strong>\n${link}</body>`;
}

/** Card names stay short; the whole note goes in the description when it runs longer. */
const FEEDBACK_TITLE_MAX = 80;

/**
 * A feedback note as a card: the first line names it, cut at a word near 80 characters. The
 * description repeats the whole note only when the name could not hold all of it.
 */
export function feedbackCardText(
  text: string,
): { readonly title: string; readonly body: string } | null {
  const note = text.trim();
  if (note === "") return null;
  const firstLine = note.split("\n", 1)[0]!.trim();
  let title = firstLine;
  if (title.length > FEEDBACK_TITLE_MAX) {
    const cut = title.lastIndexOf(" ", FEEDBACK_TITLE_MAX);
    title = `${title.slice(0, cut > FEEDBACK_TITLE_MAX / 2 ? cut : FEEDBACK_TITLE_MAX).trimEnd()}…`;
  }
  return { title, body: title === note ? "" : note };
}

/** The feedback card's description: the note, then where it was written. */
export function feedbackCardNotes(input: {
  readonly body: string;
  readonly context: string | null;
  readonly threadLink: string | null;
}): string {
  const parts: string[] = [];
  if (input.body !== "") parts.push(escapeXml(input.body));
  const meta: string[] = [];
  if (input.context !== null && input.context.trim() !== "") {
    meta.push(escapeXml(input.context.trim()));
  }
  if (input.threadLink !== null) {
    meta.push(`<a href="${escapeXml(input.threadLink)}">▶ Open the thread it was sent from</a>`);
  }
  if (meta.length > 0)
    parts.push(`<em>Sent from Slub Code's Feedback button</em>\n${meta.join("\n")}`);
  else parts.push("<em>Sent from Slub Code's Feedback button</em>");
  return `<body>${parts.join("\n\n")}</body>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Notes seed a new thread's draft; this is the prompt it starts with. */
export function promptFromCard(card: { readonly name: string; readonly notes: string }): string {
  const notes = card.notes.trim();
  return notes === "" ? card.name : `${card.name}\n\n${notes}`;
}
