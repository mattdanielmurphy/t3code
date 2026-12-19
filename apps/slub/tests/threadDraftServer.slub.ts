import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { AuthEnvironmentMaintainScope, AuthSessionId, ThreadId } from "@t3tools/contracts";
import type { AuthenticatedSession } from "../../server/src/auth/EnvironmentAuth.ts";
import { makeThreadDraftStore } from "../threadDraftServer.ts";

const session = (subject: string): AuthenticatedSession => ({
  subject,
  sessionId: AuthSessionId.make(subject),
  method: "bearer-access-token",
  scopes: [AuthEnvironmentMaintainScope],
});

it.effect("limits drafts by owner and thread and retires a sent revision", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, deleted_at TEXT)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES ('alpha', NULL), ('beta', NULL)`;
    const store = yield* makeThreadDraftStore;
    const chrome = session("one-time-token");
    const desktop = session("desktop-bootstrap");
    const other = session("another-owner");
    const alpha = ThreadId.make("alpha");
    const read = (who: AuthenticatedSession, threadId = alpha) =>
      store.exchange(who, { threadId, sessionId: who.sessionId });
    const write = { revision: 0, text: "private test draft" };
    expect(
      (yield* store.exchange(chrome, { threadId: alpha, sessionId: chrome.sessionId, write }))
        .revision,
    ).toBe(1);
    expect((yield* read(desktop)).text).toBe(write.text);
    expect((yield* read(other)).text).toBe("");
    expect((yield* read(desktop, ThreadId.make("beta"))).text).toBe("");
    expect((yield* Effect.flip(read(chrome, ThreadId.make("missing"))))._tag).toBe(
      "ThreadDraftError",
    );
    expect((yield* Effect.flip(read({ ...chrome, scopes: [] })))._tag).toBe("ThreadDraftError");
    expect(
      (yield* Effect.flip(store.exchange(other, { threadId: alpha, sessionId: chrome.sessionId })))
        ._tag,
    ).toBe("ThreadDraftError");

    yield* store.consume(other, alpha, write.text);
    expect((yield* read(chrome)).text).toBe(write.text);
    yield* store.consume(desktop, alpha, write.text);
    const stale = yield* store.exchange(chrome, {
      threadId: alpha,
      sessionId: chrome.sessionId,
      write: { ...write, revision: 1 },
    });
    expect(stale).toMatchObject({ revision: 2, text: "" });
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
