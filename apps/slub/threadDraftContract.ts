import * as Schema from "effect/Schema";
import { ThreadId } from "../../packages/contracts/src/baseSchemas.ts";

export const ThreadDraftWrite = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  text: Schema.String.check(Schema.isMaxLength(1_000_000)),
});
export type ThreadDraftWrite = typeof ThreadDraftWrite.Type;

export const ThreadDraftExchange = Schema.Struct({
  threadId: ThreadId,
  sessionId: Schema.String,
  write: Schema.optionalKey(ThreadDraftWrite),
});
export type ThreadDraftExchange = typeof ThreadDraftExchange.Type;

export const ThreadDraftSnapshot = Schema.Struct({
  ...ThreadDraftWrite.fields,
  owner: Schema.String,
});
export type ThreadDraftSnapshot = typeof ThreadDraftSnapshot.Type;

export class ThreadDraftError extends Schema.TaggedError<ThreadDraftError>()("ThreadDraftError", {
  message: Schema.String,
}) {}
