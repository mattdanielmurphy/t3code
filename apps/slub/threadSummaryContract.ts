import * as Schema from "effect/Schema";

export class SlubThreadSummaryError extends Schema.TaggedError<SlubThreadSummaryError>()(
  "SlubThreadSummaryError",
  { message: Schema.String },
) {}

/** The rolling summary kept for one thread. `throughRunOrdinal` is the last run it covers. */
export const SlubThreadSummary = Schema.Struct({
  text: Schema.String,
  throughRunOrdinal: Schema.Number,
  turnCount: Schema.Number,
  updatedAt: Schema.String,
});
export type SlubThreadSummary = typeof SlubThreadSummary.Type;

export const SlubThreadSummaryInput = Schema.Struct({ threadId: Schema.String });
export type SlubThreadSummaryInput = typeof SlubThreadSummaryInput.Type;

/** `summary` is null until the thread has enough turns, or while summaries are switched off. */
export const SlubThreadSummaryResult = Schema.Struct({
  enabled: Schema.Boolean,
  summary: Schema.NullOr(SlubThreadSummary),
});
export type SlubThreadSummaryResult = typeof SlubThreadSummaryResult.Type;

/** Threads shorter than this many completed turns get no summary. */
export const MIN_SUMMARY_TURNS = 3;
/** One update reads at most this many new turns; a longer backlog is caught up over later turns. */
export const MAX_TURNS_PER_UPDATE = 12;
/** Each side of a turn is cut to this many characters before it reaches the model. */
export const MAX_TURN_SIDE_CHARS = 1_500;
/** Above this length the next update rewrites the summary shorter instead of appending. */
export const CONDENSE_ABOVE_CHARS = 2_400;
export const CONDENSE_TARGET_CHARS = 1_200;
/** A stored summary never exceeds this, whatever the model returns. */
export const MAX_SUMMARY_CHARS = 4_000;

export interface SummaryTurn {
  readonly user: string;
  readonly assistant: string;
}

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  const head = Math.ceil(limit * 0.7);
  const tail = limit - head;
  return `${trimmed.slice(0, head)}\n[…cut…]\n${trimmed.slice(trimmed.length - tail)}`;
}

export function needsCondensing(previous: string | null): boolean {
  return previous !== null && previous.length > CONDENSE_ABOVE_CHARS;
}

/**
 * The prompt for one incremental update: the previous summary plus only the turns since it,
 * never the whole transcript.
 */
export function buildSummaryPrompt(input: {
  readonly previous: string | null;
  readonly turns: ReadonlyArray<SummaryTurn>;
}): string {
  const turns = input.turns
    .map(
      (turn, index) =>
        `<turn n="${index + 1}">\n<user>\n${clip(turn.user, MAX_TURN_SIDE_CHARS)}\n</user>\n<assistant>\n${clip(turn.assistant, MAX_TURN_SIDE_CHARS)}\n</assistant>\n</turn>`,
    )
    .join("\n");
  const condense = needsCondensing(input.previous);
  const length = condense
    ? `The previous summary has grown long. Rewrite it so the whole result is under ${CONDENSE_TARGET_CHARS} characters: keep decisions, the current state and open questions, and drop detail that no longer matters.`
    : `Keep the whole result under ${CONDENSE_ABOVE_CHARS} characters.`;
  return `You keep a short running summary of a coding-agent conversation so that someone, or a fresh agent session, can pick the thread up cold.

Update the summary with the new turns below. Cover what the thread is for, what was decided or built, the current state, and what is still open. Name files, commands and decisions when they matter. Write plain prose or short bullets with no heading, preamble or code fence. Do not use tools. ${length}

<previous_summary>
${input.previous === null || input.previous.trim() === "" ? "(none yet)" : input.previous.trim()}
</previous_summary>

<new_turns>
${turns}
</new_turns>

Return only the updated summary.`;
}

/** The model's text as it is stored: no fence or surrounding space, and never over the cap. */
export function cleanSummary(text: string): string {
  const unfenced = text
    .trim()
    .replace(/^```[a-z]*\n?/i, "")
    .replace(/\n?```$/, "")
    .trim();
  return unfenced.length <= MAX_SUMMARY_CHARS
    ? unfenced
    : `${unfenced.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}

export interface SummaryRun {
  readonly id: string;
  readonly ordinal: number;
  readonly status: string;
}

/** Completed runs the summary does not cover yet, oldest first, capped for one update. */
export function selectNewRuns<Run extends SummaryRun>(
  runs: ReadonlyArray<Run>,
  throughRunOrdinal: number,
): ReadonlyArray<Run> {
  return runs
    .filter((run) => run.status === "completed" && run.ordinal > throughRunOrdinal)
    .toSorted((a, b) => a.ordinal - b.ordinal)
    .slice(0, MAX_TURNS_PER_UPDATE);
}

/** Whether a thread has enough completed turns to be worth summarizing. */
export function longEnoughToSummarize(runs: ReadonlyArray<SummaryRun>): boolean {
  return runs.filter((run) => run.status === "completed").length >= MIN_SUMMARY_TURNS;
}

export interface SummaryMessage {
  readonly runId: string | null;
  readonly role: string;
  readonly text: string;
  readonly streaming: boolean;
}

/** One turn per run: the user's words and the assistant's reply, in message order. */
export function turnsFromMessages(
  runs: ReadonlyArray<SummaryRun>,
  messages: ReadonlyArray<SummaryMessage>,
): ReadonlyArray<SummaryTurn> {
  return runs.flatMap((run) => {
    const mine = messages.filter((message) => message.runId === run.id && !message.streaming);
    const user = mine
      .filter((message) => message.role === "user")
      .map((message) => message.text)
      .join("\n\n");
    const assistant = mine
      .filter((message) => message.role === "assistant")
      .map((message) => message.text)
      .join("\n\n");
    return user.trim() === "" && assistant.trim() === "" ? [] : [{ user, assistant }];
  });
}

/** The summary as agents read it: a few lines of provenance, then the text. */
export function formatSummaryForAgent(summary: SlubThreadSummary): string {
  return `${summary.text}\n\n(Summary of ${summary.turnCount} turns, updated ${summary.updatedAt}.)`;
}
