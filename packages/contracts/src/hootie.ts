import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * `@Hootie` in a composer makes an ask on the thread, never a message to its agent. It reaches
 * Hootie as one `thread.hootie_addressed` event; the answer lands without starting a run. Only
 * the threads and outside sign-ins the `hootiePilot` setting names take part.
 */
export const HOOTIE_CONVERSATION_THREAD_ID = ThreadId.make("hootie:conversation");

export const HOOTIE_ASK_MAX_LENGTH = 4_000;
export const HOOTIE_ANSWER_MAX_LENGTH = 8_000;
/** An ask Hootie has not answered by then is stale: its answer is refused. */
export const HOOTIE_ASK_TTL_MS = 15 * 60 * 1000;
/** Asks a thread keeps, newest last. Older ones drop off. */
export const HOOTIE_EXCHANGE_LIMIT = 20;
/** Unanswered asks a thread may hold at once, so a stuck Hootie cannot pile them up. */
export const HOOTIE_WAITING_LIMIT = 3;

const MENTION = /^\s*@hootie(?![\p{L}\p{N}_-])[\s:,]*/iu;

/**
 * The text a composer message addresses to Hootie, without its `@Hootie` prefix, or null when
 * the message does not start with an explicit `@Hootie` mention or says nothing after it.
 */
export const parseHootieMention = (text: string): string | null => {
  const match = MENTION.exec(text);
  if (match === null) return null;
  const rest = text.slice(match[0].length).trim();
  return rest.length === 0 ? null : rest;
};

export const ThreadHootieAnswer = Schema.Struct({
  text: Schema.String,
  answeredAt: IsoDateTime,
});
export type ThreadHootieAnswer = typeof ThreadHootieAnswer.Type;

export const ThreadHootieExchange = Schema.Struct({
  /** The ask's id; the event and the answer both name it. */
  id: MessageId,
  /** What the owner asked, without the `@Hootie` prefix. */
  text: Schema.String,
  askedAt: IsoDateTime,
  /** Absent while Hootie has not answered. */
  answer: Schema.optional(ThreadHootieAnswer),
});
export type ThreadHootieExchange = typeof ThreadHootieExchange.Type;

export const ThreadHootie = Schema.Struct({
  /** Persists the private conversation mode even when delivery is disabled. */
  conversation: Schema.optionalKey(Schema.Literal(true)),
  exchanges: Schema.Array(ThreadHootieExchange),
});
export type ThreadHootie = typeof ThreadHootie.Type;

export const isHootieAskStale = (exchange: ThreadHootieExchange, nowMs: number): boolean =>
  nowMs - Date.parse(exchange.askedAt) >= HOOTIE_ASK_TTL_MS;

export const HootiePilotSettings = Schema.Struct({
  /** Threads whose composer sends `@Hootie` messages to Hootie. Empty turns the pilot off. */
  threadIds: Schema.Array(ThreadId),
  /**
   * Outside client sessions (MCP sign-ins) that may receive asks and answer them. Empty means
   * nobody may, so asks wait and lapse.
   */
  clientSessionIds: Schema.Array(TrimmedNonEmptyString),
});
export type HootiePilotSettings = typeof HootiePilotSettings.Type;

export const HootieConversationSettings = Schema.Struct({
  threadId: ThreadId,
  clientSessionId: TrimmedNonEmptyString,
});
export type HootieConversationSettings = typeof HootieConversationSettings.Type;

export const EMPTY_HOOTIE_PILOT: HootiePilotSettings = { threadIds: [], clientSessionIds: [] };

export const isHootiePilotThread = (
  settings: HootiePilotSettings | undefined,
  threadId: string,
): boolean => settings?.threadIds.some((id) => id === threadId) ?? false;
