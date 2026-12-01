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
