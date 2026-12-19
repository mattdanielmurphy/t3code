import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { AuthEnvironmentMaintainScope } from "@t3tools/contracts";
import type { AuthenticatedSession } from "../server/src/auth/EnvironmentAuth.ts";
import { ThreadDraftError, type ThreadDraftExchange } from "./threadDraftContract.ts";

// Slub's single-owner environment issues separate subjects for local desktop bootstrap
// and its standard owner pairing links. Other subjects get separate namespaces.
const draftOwner = (session: Pick<AuthenticatedSession, "subject" | "scopes">) => {
  if (!session.scopes.includes(AuthEnvironmentMaintainScope)) return null;
  return session.subject === "desktop-bootstrap" || session.subject === "one-time-token"
    ? "local-owner"
    : `subject:${session.subject}`;
};

const unavailable = () => new ThreadDraftError({ message: "Thread draft unavailable." });
const empty = { revision: 0, text: "" };

export const makeThreadDraftStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS slub_thread_drafts (
    owner TEXT NOT NULL, thread_id TEXT NOT NULL, revision INTEGER NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY (owner, thread_id)
  )`;

  const exchange = Effect.fn("ThreadDraftStore.exchange")(function* (
    session: AuthenticatedSession,
    input: ThreadDraftExchange,
  ) {
    const owner = draftOwner(session);
    if (owner === null || session.sessionId !== input.sessionId) return yield* unavailable();
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const thread = yield* sql`SELECT 1 FROM orchestration_v2_projection_threads
            WHERE thread_id = ${input.threadId} AND deleted_at IS NULL`;
        if (thread.length === 0) return yield* unavailable();
        const [row] = yield* sql<typeof empty>`SELECT revision, text FROM slub_thread_drafts
            WHERE owner = ${owner} AND thread_id = ${input.threadId}`;
        const current = row ?? empty;
        if (
          !input.write ||
          input.write.revision !== current.revision ||
          input.write.text === current.text
        )
          return { ...current, owner };
        const revision = current.revision + 1;
        const text = input.write.text;
        yield* sql`INSERT INTO slub_thread_drafts (owner, thread_id, revision, text)
            VALUES (${owner}, ${input.threadId}, ${revision}, ${text})
            ON CONFLICT (owner, thread_id) DO UPDATE SET revision = excluded.revision, text = excluded.text`;
        return { owner, revision, text };
      }),
    );
  }, Effect.mapError(unavailable));

  // An accepted Send also retires matching text on the server. This covers a
  // closed sender, an interrupted save response and older desktop clients.
  const consume = (session: AuthenticatedSession, threadId: string, text: string) => {
    const owner = draftOwner(session);
    if (owner === null || text.trim().length === 0) return Effect.void;
    return sql`INSERT INTO slub_thread_drafts (owner, thread_id, revision, text)
      VALUES (${owner}, ${threadId}, 1, '')
      ON CONFLICT (owner, thread_id) DO UPDATE SET revision = revision + 1, text = ''
      WHERE trim(slub_thread_drafts.text, char(9, 10, 13, 32)) = ${text.trim()}`.pipe(
      Effect.asVoid,
      Effect.catch(() => Effect.logWarning("Could not retire a sent thread draft")),
    );
  };

  return { exchange, consume };
});
