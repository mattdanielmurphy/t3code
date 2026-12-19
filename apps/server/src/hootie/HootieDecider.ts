import {
  HOOTIE_ANSWER_MAX_LENGTH,
  HOOTIE_ASK_MAX_LENGTH,
  HOOTIE_EXCHANGE_LIMIT,
  HOOTIE_WAITING_LIMIT,
  isHootieAskStale,
  type OrchestrationV2AppThread,
  type OrchestrationV2ServerCommand,
  type ThreadHootieExchange,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";

export type HootieCommand = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: "thread.hootie.ask" | "thread.hootie.answer" }
>;

/** Failures an answering client is told about. */
export const HOOTIE_FAILURE = {
  unknown: "No such ask in this thread.",
  answered: "This ask already has an answer.",
  stale: "This ask lapsed before it was answered.",
  empty: "The answer is empty.",
  tooLong: `An answer holds at most ${HOOTIE_ANSWER_MAX_LENGTH} characters.`,
  askEmpty: "Say something after @Hootie.",
  askTooLong: `A message to Hootie holds at most ${HOOTIE_ASK_MAX_LENGTH} characters.`,
  busy: "Hootie has not answered your earlier messages yet.",
  outOfOrder: "Answer the earliest unanswered Hootie message first.",
  duplicate: "This ask was already sent.",
} as const;

/** Keeps every unanswered ask and only the newest others. */
const trim = (exchanges: ReadonlyArray<ThreadHootieExchange>, nowMs: number) => {
  let budget = HOOTIE_EXCHANGE_LIMIT;
  const kept: Array<ThreadHootieExchange> = [];
  for (const exchange of exchanges.toReversed()) {
    const waiting = exchange.answer === undefined && !isHootieAskStale(exchange, nowMs);
    if (!waiting) {
      if (budget === 0) continue;
      budget -= 1;
    }
    kept.push(exchange);
  }
  return kept.toReversed();
};

/**
 * The thread after an ask or an answer, or why it was refused. Returns the same thread when an
 * answer repeats the one already recorded, so a retried answer lands once.
 */
export function decideHootieCommand(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly command: HootieCommand;
  readonly now: DateTime.Utc;
  readonly conversation?: boolean;
}): Result.Result<OrchestrationV2AppThread, string> {
  const { thread, command } = input;
  const nowMs = DateTime.toEpochMillis(input.now);
  const nowIso = DateTime.formatIso(input.now);
  const exchanges = thread.hootie?.exchanges ?? [];
  const conversation = input.conversation === true || thread.hootie?.conversation === true;
  const mode = conversation ? { conversation: true as const } : {};
  const text = command.text.trim();
  switch (command.type) {
    case "thread.hootie.ask": {
      if (text.length === 0) {
        return Result.fail(conversation ? "Write a message to Hootie." : HOOTIE_FAILURE.askEmpty);
      }
      if (text.length > HOOTIE_ASK_MAX_LENGTH) return Result.fail(HOOTIE_FAILURE.askTooLong);
      if (exchanges.some((exchange) => exchange.id === command.askId)) {
        return Result.fail(HOOTIE_FAILURE.duplicate);
      }
      const waiting = exchanges.filter(
        (exchange) =>
          exchange.answer === undefined && (conversation || !isHootieAskStale(exchange, nowMs)),
      ).length;
      if (waiting >= HOOTIE_WAITING_LIMIT) return Result.fail(HOOTIE_FAILURE.busy);
      return Result.succeed({
        ...thread,
        hootie: {
          ...mode,
          exchanges: conversation
            ? [...exchanges, { id: command.askId, text, askedAt: nowIso }]
            : trim([...exchanges, { id: command.askId, text, askedAt: nowIso }], nowMs),
        },
      });
    }
    case "thread.hootie.answer": {
      const exchange = exchanges.find((candidate) => candidate.id === command.askId);
      if (exchange === undefined) return Result.fail(HOOTIE_FAILURE.unknown);
      if (exchange.answer !== undefined) {
        return exchange.answer.text === text
          ? Result.succeed(thread)
          : Result.fail(HOOTIE_FAILURE.answered);
      }
      if (conversation) {
        if (exchanges.find((candidate) => candidate.answer === undefined) !== exchange) {
          return Result.fail(HOOTIE_FAILURE.outOfOrder);
        }
      } else if (isHootieAskStale(exchange, nowMs)) {
        return Result.fail(HOOTIE_FAILURE.stale);
      }
      if (text.length === 0) return Result.fail(HOOTIE_FAILURE.empty);
      if (text.length > HOOTIE_ANSWER_MAX_LENGTH) return Result.fail(HOOTIE_FAILURE.tooLong);
      return Result.succeed({
        ...thread,
        hootie: {
          ...mode,
          exchanges: exchanges.map((candidate) =>
            candidate.id === command.askId
              ? { ...candidate, answer: { text, answeredAt: nowIso } }
              : candidate,
          ),
        },
      });
    }
  }
}
