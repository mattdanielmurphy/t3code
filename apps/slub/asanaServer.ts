import { isDelegatedAppThread, type ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../server/src/auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../server/src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../server/src/orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../server/src/serverActivation.ts";
import { AsanaApiError, makeAsanaClient, type AsanaClient } from "./asanaApi.ts";
import {
  AUTO_ATTACH_MIN_TURNS,
  feedbackCardNotes,
  feedbackCardText,
  PREFERRED_SECTION,
  autoAttachSkip,
  buildCardNotes,
  cardDescription,
  pickMatchingCard,
} from "./asanaCore.ts";
import {
  SlubAsanaError,
  type SlubAsanaAgentCard,
  type SlubAsanaCard,
  type SlubAsanaInput,
  type SlubAsanaLink,
  type SlubAsanaResult,
} from "./asanaContract.ts";
import {
  DEFAULT_LINK_BASE,
  asanaCardUrl,
  parseBoardUrl,
  parseCardRef,
  threadOpenLink,
} from "./asanaLinks.ts";
import { readThreadSummary } from "./threadSummaryServer.ts";

const TOKEN_SECRET = "slub-asana-access-token";

type Sql = SqlClient.SqlClient;

/** Everything the Asana actions reach outside the database for. Tests pass fakes. */
export interface AsanaDeps {
  readonly sql: Sql;
  readonly readToken: Effect.Effect<string | null>;
  readonly writeToken: (token: string) => Effect.Effect<void, SlubAsanaError>;
  readonly clearToken: Effect.Effect<void, SlubAsanaError>;
  readonly environmentId: Effect.Effect<string>;
  readonly client: (token: string) => AsanaClient;
}

const isAsanaApiError = Schema.is(AsanaApiError);
const isSlubAsanaError = Schema.is(SlubAsanaError);

const fail = (message: string) => new SlubAsanaError({ message });

const failureText = (error: unknown): string =>
  isAsanaApiError(error)
    ? error.kind === "auth"
      ? "Asana rejected the access token. Paste a new one in Settings."
      : error.message
    : `Asana request failed: ${String(error)}`;

export const ensureTables = Effect.fn("SlubAsana.ensureTables")(function* (sql: Sql) {
  yield* sql`
    CREATE TABLE IF NOT EXISTS slub_asana_links (
      thread_id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      task_gid TEXT,
      project_gid TEXT,
      name TEXT,
      url TEXT,
      source TEXT,
      linked_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS slub_asana_boards (
      project_id TEXT PRIMARY KEY,
      board_url TEXT NOT NULL,
      project_gid TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS slub_asana_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `;
  // A server that stopped mid-create leaves a claim no one is finishing.
  yield* sql`DELETE FROM slub_asana_links WHERE state = 'pending'`;
});

type LinkRow = {
  readonly state: string;
  readonly task_gid: string | null;
  readonly project_gid: string | null;
  readonly name: string | null;
  readonly url: string | null;
  readonly source: string | null;
  readonly linked_at: string;
};

const rowToLink = (row: LinkRow | undefined): SlubAsanaLink | null =>
  row === undefined || row.state !== "linked" || row.task_gid === null
    ? null
    : {
        taskGid: row.task_gid,
        projectGid: row.project_gid,
        name: row.name ?? "",
        url: row.url ?? asanaCardUrl(row.project_gid, row.task_gid),
        source: row.source === "manual" ? "manual" : "auto",
        linkedAt: row.linked_at,
      };

/** Any row, including an unlink: a thread with one is never auto-attached again. */
export const readLinkRow = (sql: Sql, threadId: string) =>
  sql<LinkRow>`
    SELECT state, task_gid, project_gid, name, url, source, linked_at
    FROM slub_asana_links WHERE thread_id = ${threadId}
  `.pipe(Effect.map((rows) => rows[0]));

export const readLink = (sql: Sql, threadId: string) =>
  readLinkRow(sql, threadId).pipe(Effect.map(rowToLink));

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

export const saveLink = Effect.fn("SlubAsana.saveLink")(function* (
  sql: Sql,
  input: {
    readonly threadId: string;
    readonly taskGid: string;
    readonly projectGid: string | null;
    readonly name: string;
    readonly url: string;
    readonly source: "auto" | "manual";
  },
) {
  const at = yield* nowIso;
  yield* sql`
    INSERT INTO slub_asana_links
      (thread_id, state, task_gid, project_gid, name, url, source, linked_at)
    VALUES (${input.threadId}, 'linked', ${input.taskGid}, ${input.projectGid}, ${input.name},
      ${input.url}, ${input.source}, ${at})
    ON CONFLICT(thread_id) DO UPDATE SET
      state = 'linked', task_gid = excluded.task_gid, project_gid = excluded.project_gid,
      name = excluded.name, url = excluded.url, source = excluded.source,
      linked_at = excluded.linked_at
  `;
});

/** Keeps a tombstone so the thread is not given a card again. */
export const markUnlinked = Effect.fn("SlubAsana.markUnlinked")(function* (
  sql: Sql,
  threadId: string,
) {
  const at = yield* nowIso;
  yield* sql`
    INSERT INTO slub_asana_links (thread_id, state, linked_at) VALUES (${threadId}, 'unlinked', ${at})
    ON CONFLICT(thread_id) DO UPDATE SET
      state = 'unlinked', task_gid = NULL, project_gid = NULL, name = NULL, url = NULL,
      source = NULL, linked_at = excluded.linked_at
  `;
});

export const readBoard = (sql: Sql, projectId: string) =>
  sql<{ board_url: string; project_gid: string }>`
    SELECT board_url, project_gid FROM slub_asana_boards WHERE project_id = ${projectId}
  `.pipe(Effect.map((rows) => rows[0] ?? null));

const projectIdForGids = Effect.fn("SlubAsana.projectIdForGids")(function* (
  sql: Sql,
  gids: readonly string[],
) {
  for (const gid of gids) {
    const rows = yield* sql<{ project_id: string }>`
      SELECT project_id FROM slub_asana_boards WHERE project_gid = ${gid} LIMIT 1
    `;
    if (rows[0] !== undefined) return { projectGid: gid, projectId: rows[0].project_id };
  }
  return { projectGid: gids[0] ?? null, projectId: null };
});

export const readSetting = (sql: Sql, key: string) =>
  sql<{ value: string }>`SELECT value FROM slub_asana_settings WHERE key = ${key}`.pipe(
    Effect.map((rows) => rows[0]?.value ?? null),
  );

export const writeSetting = (sql: Sql, key: string, value: string | null) =>
  value === null
    ? sql`DELETE FROM slub_asana_settings WHERE key = ${key}`
    : sql`
        INSERT INTO slub_asana_settings (key, value) VALUES (${key}, ${value})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `;

/** Asana calls that go wrong become messages, and a refused token is remembered. */
const asana = <A>(deps: AsanaDeps, call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (error) =>
      isAsanaApiError(error)
        ? error
        : new AsanaApiError({ kind: "network", message: String(error) }),
  }).pipe(
    Effect.tapError((error) =>
      error.kind === "auth"
        ? writeSetting(deps.sql, "tokenRejected", "1").pipe(Effect.ignore)
        : Effect.void,
    ),
    Effect.mapError((error) => fail(failureText(error))),
  );

const dbError = (error: unknown) => fail(`The Asana link store failed: ${String(error)}`);

/** The Slub Code project's own board stands in until a feedback board is chosen. */
const FEEDBACK_DEFAULT_PROJECT_TITLE = "slub code";

/** Where feedback cards go: the chosen board, else the Slub Code project's board, else null. */
export const readFeedbackBoard = Effect.fn("SlubAsana.readFeedbackBoard")(function* (sql: Sql) {
  const chosen = yield* readSetting(sql, "feedbackBoard");
  const parsed = chosen === null ? null : parseBoardUrl(chosen);
  if (chosen !== null && parsed !== null) {
    return { boardUrl: chosen, projectGid: parsed.projectGid, isDefault: false };
  }
  // The project table belongs to the server; a database without it simply has no default.
  const rows = yield* sql<{ board_url: string; project_gid: string }>`
    SELECT b.board_url, b.project_gid
    FROM slub_asana_boards b JOIN projection_projects p ON p.project_id = b.project_id
    WHERE lower(trim(p.title)) = ${FEEDBACK_DEFAULT_PROJECT_TITLE} AND p.deleted_at IS NULL
    LIMIT 1
  `.pipe(Effect.orElseSucceed(() => []));
  const row = rows[0];
  return row === undefined
    ? null
    : { boardUrl: row.board_url, projectGid: row.project_gid, isDefault: true };
});

/** Feedback lands in a Feedback, Inbox or ideas column when the board has one. */
const FEEDBACK_SECTION_HINTS = ["feedback", "inbox", "idea"];

const MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024;

const requireClient = Effect.fn("SlubAsana.requireClient")(function* (deps: AsanaDeps) {
  const token = yield* deps.readToken;
  if (token === null) return yield* fail("Asana is not connected. Add a token in Settings.");
  return deps.client(token);
});

export const getSnapshot = Effect.fn("SlubAsana.snapshot")(function* (
  deps: AsanaDeps,
  target: { readonly projectId?: string | undefined; readonly threadId?: string | undefined } = {},
  card: SlubAsanaCard | null = null,
) {
  const { sql } = deps;
  const token = yield* deps.readToken;
  const board = target.projectId === undefined ? null : yield* readBoard(sql, target.projectId);
  const link = target.threadId === undefined ? null : yield* readLink(sql, target.threadId);
  const feedback = yield* readFeedbackBoard(sql);
  return {
    connected: token !== null,
    tokenRejected: token !== null && (yield* readSetting(sql, "tokenRejected")) === "1",
    userName: token === null ? null : yield* readSetting(sql, "userName"),
    autoAttach: (yield* readSetting(sql, "autoAttach")) !== "off",
    linkBase: (yield* readSetting(sql, "linkBase")) ?? DEFAULT_LINK_BASE,
    boardUrl: board?.board_url ?? null,
    feedbackBoardUrl: feedback?.boardUrl ?? null,
    feedbackBoardIsDefault: feedback?.isDefault ?? false,
    link,
    card,
  } satisfies SlubAsanaResult;
});

const readCard = Effect.fn("SlubAsana.readCard")(function* (deps: AsanaDeps, taskGid: string) {
  const client = yield* requireClient(deps);
  const task = yield* asana(deps, () => client.task(taskGid));
  const { projectGid, projectId } = yield* projectIdForGids(deps.sql, task.projectGids);
  return {
    gid: task.gid,
    name: task.name,
    notes: task.notes,
    url: task.permalinkUrl ?? asanaCardUrl(projectGid, task.gid),
    projectGid,
    projectId,
  } satisfies SlubAsanaCard;
});

/** Every action the overlay's single websocket method serves. */
export const runAsanaAction = Effect.fn("SlubAsana.action")(
  function* (deps: AsanaDeps, input: SlubAsanaInput) {
    const { sql } = deps;
    switch (input.action) {
      case "state":
        return yield* getSnapshot(deps, input);
      case "connect": {
        const token = input.token.trim();
        if (token === "") return yield* fail("Paste an Asana personal access token.");
        const userName = yield* asana(deps, () => deps.client(token).me());
        yield* deps.writeToken(token);
        yield* writeSetting(sql, "userName", userName);
        yield* writeSetting(sql, "tokenRejected", null);
        return yield* getSnapshot(deps);
      }
      case "disconnect":
        yield* deps.clearToken;
        yield* writeSetting(sql, "userName", null);
        yield* writeSetting(sql, "tokenRejected", null);
        return yield* getSnapshot(deps);
      case "settings": {
        if (input.autoAttach !== undefined) {
          yield* writeSetting(sql, "autoAttach", input.autoAttach ? null : "off");
        }
        if (input.linkBase !== undefined) {
          const base = input.linkBase.trim().replace(/\/+$/, "");
          if (base !== "" && !/^https:\/\/[^\s/]+$/.test(base)) {
            return yield* fail(
              "The link address must be a plain https address, like https://open.slub.cc.",
            );
          }
          yield* writeSetting(
            sql,
            "linkBase",
            base === "" || base === DEFAULT_LINK_BASE ? null : base,
          );
        }
        if (input.feedbackBoard !== undefined) {
          const url = input.feedbackBoard.trim();
          if (url !== "" && parseBoardUrl(url) === null) {
            return yield* fail(
              "That is not an Asana project link. Open the board in Asana and copy its address.",
            );
          }
          yield* writeSetting(sql, "feedbackBoard", url === "" ? null : url);
        }
        return yield* getSnapshot(deps);
      }
      case "setBoard": {
        const url = input.url.trim();
        if (url === "") {
          yield* sql`DELETE FROM slub_asana_boards WHERE project_id = ${input.projectId}`;
        } else {
          const parsed = parseBoardUrl(url);
          if (parsed === null) {
            return yield* fail(
              "That is not an Asana project link. Open the board in Asana and copy its address.",
            );
          }
          yield* sql`
          INSERT INTO slub_asana_boards (project_id, board_url, project_gid)
          VALUES (${input.projectId}, ${url}, ${parsed.projectGid})
          ON CONFLICT(project_id) DO UPDATE SET
            board_url = excluded.board_url, project_gid = excluded.project_gid
        `;
        }
        return yield* getSnapshot(deps, { projectId: input.projectId });
      }
      case "link": {
        const ref = parseCardRef(input.card);
        if (ref === null) {
          return yield* fail("That is not an Asana card link. Paste the card's address or its id.");
        }
        const card = yield* readCard(deps, ref.taskGid);
        yield* saveLink(sql, {
          threadId: input.threadId,
          taskGid: card.gid,
          projectGid: ref.projectGid ?? card.projectGid,
          name: card.name,
          url: card.url,
          source: "manual",
        });
        return yield* getSnapshot(deps, { threadId: input.threadId, projectId: input.projectId });
      }
      case "unlink":
        yield* markUnlinked(sql, input.threadId);
        return yield* getSnapshot(deps, { threadId: input.threadId });
      case "card": {
        const card = yield* readCard(deps, input.taskGid);
        return yield* getSnapshot(deps, {}, card);
      }
      case "feedback":
        return yield* getSnapshot(deps, {}, yield* fileFeedback(deps, input));
    }
  },
  (effect) =>
    effect.pipe(Effect.mapError((error) => (isSlubAsanaError(error) ? error : dbError(error)))),
);

/** Files a feedback note as a card on the feedback board, with its screenshot attached. */
const fileFeedback = Effect.fn("SlubAsana.feedback")(function* (
  deps: AsanaDeps,
  input: Extract<SlubAsanaInput, { action: "feedback" }>,
) {
  const { sql } = deps;
  const note = feedbackCardText(input.text);
  if (note === null) return yield* fail("Write a few words first.");
  const image = input.image === undefined ? null : Buffer.from(input.image.base64, "base64");
  if (image !== null && image.byteLength > MAX_FEEDBACK_IMAGE_BYTES) {
    return yield* fail("That screenshot is over 10 MB. Crop it and try again.");
  }
  const board = yield* readFeedbackBoard(sql);
  if (board === null) {
    return yield* fail("Pick a board for feedback in Settings → Asana.");
  }
  const client = yield* requireClient(deps);
  const sections = yield* asana(deps, () => client.sections(board.projectGid));
  const section =
    FEEDBACK_SECTION_HINTS.map((hint) =>
      sections.find((s) => s.name.toLowerCase().includes(hint)),
    ).find((found) => found !== undefined) ??
    sections[0] ??
    null;
  const threadLink =
    input.threadId === undefined
      ? null
      : threadOpenLink(
          (yield* readSetting(sql, "linkBase")) ?? DEFAULT_LINK_BASE,
          yield* deps.environmentId,
          input.threadId,
        );
  const created = yield* asana(deps, () =>
    client.createTask({
      projectGid: board.projectGid,
      sectionGid: section?.gid ?? null,
      name: note.title,
      htmlNotes: feedbackCardNotes({
        body: note.body,
        context: input.context ?? null,
        threadLink,
      }),
    }),
  );
  if (image !== null && input.image !== undefined) {
    const { name, mimeType } = input.image;
    yield* asana(deps, () =>
      client.attach({ taskGid: created.gid, name, mimeType, bytes: new Uint8Array(image) }),
    ).pipe(
      // The note itself is saved; say the picture is missing rather than lose the card.
      Effect.mapError((error) =>
        fail(`The card was made, but the screenshot did not upload. ${error.message}`),
      ),
    );
  }
  return {
    gid: created.gid,
    name: created.name || note.title,
    notes: created.notes,
    url: created.permalinkUrl ?? asanaCardUrl(board.projectGid, created.gid),
    projectGid: board.projectGid,
    projectId: null,
  } satisfies SlubAsanaCard;
});

/** The card for an agent's thread read, or null: no table, no link, or an unlinked thread. */
export const toAgentCard = (link: SlubAsanaLink | null): SlubAsanaAgentCard | null =>
  link === null ? null : { taskGid: link.taskGid, name: link.name, url: link.url };

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export const depsFromSecrets = (
  sql: Sql,
  secrets: ServerSecretStore.ServerSecretStore["Service"],
  environmentId: Effect.Effect<string>,
  client: (token: string) => AsanaClient = (token) => makeAsanaClient(token),
): AsanaDeps => ({
  sql,
  readToken: Effect.suspend(() => secrets.get(TOKEN_SECRET)).pipe(
    Effect.map((value) =>
      Option.isSome(value) && value.value.length > 0 ? decoder.decode(value.value) : null,
    ),
    Effect.orElseSucceed(() => null),
  ),
  writeToken: (token) =>
    secrets
      .set(TOKEN_SECRET, encoder.encode(token))
      .pipe(Effect.mapError(() => fail("Could not save the Asana token on this machine."))),
  clearToken: secrets
    .remove(TOKEN_SECRET)
    .pipe(Effect.mapError(() => fail("Could not remove the Asana token from this machine."))),
  environmentId,
  client,
});

/**
 * Deps from the request context. The websocket method and the agent tools share this so neither
 * needs the worker's service; a server without the database or secret store says so.
 */
const contextDeps = Effect.gen(function* () {
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const secrets = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  if (Option.isNone(sql) || Option.isNone(secrets) || Option.isNone(environment)) {
    return yield* fail("Asana is not available on this server.");
  }
  const deps = depsFromSecrets(sql.value, secrets.value, environment.value.getEnvironmentId);
  yield* ensureTables(sql.value).pipe(Effect.mapError(dbError));
  return deps;
});

/** The websocket method. */
export const slubAsanaEffect = Effect.fn("SlubAsana.rpc")(function* (input: SlubAsanaInput) {
  const deps = yield* contextDeps;
  return yield* runAsanaAction(deps, input);
});

/** The card an agent sees for a thread, for `t3_thread_read`. Never fails. */
export const readThreadCard = Effect.fn("SlubAsana.readThreadCard")(function* (threadId: string) {
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  if (Option.isNone(sql)) return null;
  return yield* readLink(sql.value, threadId).pipe(
    Effect.map(toAgentCard),
    Effect.orElseSucceed(() => null),
  );
});

/** The card actions behind the agent tool. */
export const threadCardAction = Effect.fn("SlubAsana.threadCard")(function* (
  input:
    | { readonly action: "read"; readonly threadId: string }
    | {
        readonly action: "link";
        readonly threadId: string;
        readonly projectId: string;
        readonly card: string;
      }
    | { readonly action: "unlink"; readonly threadId: string },
) {
  const deps = yield* contextDeps;
  const result =
    input.action === "read"
      ? yield* getSnapshot(deps, { threadId: input.threadId })
      : yield* runAsanaAction(deps, input);
  return toAgentCard(result.link);
});

type AutoAttachThread = {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
};

/** Links a thread to a matching open card, or creates one. Returns what it did, for the log. */
export const attachThread = Effect.fn("SlubAsana.attach")(function* (
  deps: AsanaDeps,
  thread: AutoAttachThread,
) {
  const { sql } = deps;
  const board = yield* readBoard(sql, thread.projectId);
  if (board === null) return "no-board" as const;
  // The claim is the one-card-per-thread guard: only the insert that wins goes on to Asana.
  const claimed = yield* sql<{ thread_id: string }>`
    INSERT INTO slub_asana_links (thread_id, state, linked_at)
    VALUES (${thread.id}, 'pending', ${yield* nowIso})
    ON CONFLICT(thread_id) DO NOTHING
    RETURNING thread_id
  `;
  if (claimed.length === 0) return "already-decided" as const;

  const attach = Effect.gen(function* () {
    const client = yield* requireClient(deps);
    const open = yield* asana(deps, () => client.openTasks(board.project_gid));
    const match = pickMatchingCard(thread.title, open);
    if (match !== null) {
      yield* saveLink(sql, {
        threadId: thread.id,
        taskGid: match.gid,
        projectGid: board.project_gid,
        name: match.name,
        url: match.permalinkUrl ?? asanaCardUrl(board.project_gid, match.gid),
        source: "auto",
      });
      return "matched" as const;
    }
    const sections = yield* asana(deps, () => client.sections(board.project_gid));
    const section =
      sections.find((s) => s.name.trim().toLowerCase() === PREFERRED_SECTION.toLowerCase()) ??
      sections[0] ??
      null;
    const base = (yield* readSetting(sql, "linkBase")) ?? DEFAULT_LINK_BASE;
    const summary = yield* readThreadSummary(thread.id).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const notes = buildCardNotes({
      description: cardDescription(summary.summary?.text ?? null, thread.title),
      title: thread.title,
      openLink: threadOpenLink(base, yield* deps.environmentId, thread.id),
    });
    const created = yield* asana(deps, () =>
      client.createTask({
        projectGid: board.project_gid,
        sectionGid: section?.gid ?? null,
        name: thread.title,
        htmlNotes: notes,
      }),
    );
    yield* saveLink(sql, {
      threadId: thread.id,
      taskGid: created.gid,
      projectGid: board.project_gid,
      name: created.name || thread.title,
      url: created.permalinkUrl ?? asanaCardUrl(board.project_gid, created.gid),
      source: "auto",
    });
    return "created" as const;
  });

  // A failed attempt gives the claim back so the thread's next turn tries again.
  return yield* attach.pipe(
    Effect.tapError(() =>
      sql`DELETE FROM slub_asana_links WHERE thread_id = ${thread.id} AND state = 'pending'`.pipe(
        Effect.ignore,
      ),
    ),
  );
});

export const make = Effect.fn("SlubAsana.make")(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const sql = yield* SqlClient.SqlClient;
  yield* ensureTables(sql);
  const deps = depsFromSecrets(sql, secrets, environment.getEnvironmentId);

  const consider = Effect.fn("SlubAsana.consider")(function* (threadId: ThreadId) {
    const withRuns = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["completed"],
    });
    const thread = withRuns.thread;
    const completedTurns = withRuns.runs.length;
    // Cheap checks first: most completed runs end here without touching the database.
    if (completedTurns < AUTO_ATTACH_MIN_TURNS) return;
    const row = yield* readLinkRow(sql, threadId);
    const board = yield* readBoard(sql, thread.projectId);
    const skip = autoAttachSkip({
      relationshipToParent: thread.lineage.relationshipToParent,
      sideChat: thread.lineage.sideChat === true,
      workflowStep: thread.lineage.workflowStep === true,
      delegated: isDelegatedAppThread(thread),
      completedTurns,
      hasRecord: row !== undefined,
      hasBoard: board !== null,
      hasToken: (yield* deps.readToken) !== null,
      enabled: (yield* readSetting(sql, "autoAttach")) !== "off",
    });
    if (skip !== null) return;
    yield* attachThread(deps, { id: threadId, projectId: thread.projectId, title: thread.title });
  });

  const forget = (threadId: ThreadId) =>
    sql`DELETE FROM slub_asana_links WHERE thread_id = ${threadId}`.pipe(
      Effect.catch((cause) => Effect.logWarning("asana link delete failed", { threadId, cause })),
    );

  const start = Effect.fn("SlubAsana.start")(function* () {
    const workers = yield* FiberMap.make<ThreadId>();
    // One attempt per thread at a time; the next completed turn retries a failed one.
    const active = new Set<ThreadId>();
    const run = (threadId: ThreadId) =>
      Effect.suspend(() => {
        if (active.has(threadId)) return Effect.void;
        active.add(threadId);
        return FiberMap.run(
          workers,
          threadId,
          consider(threadId).pipe(
            Effect.catch((cause) => Effect.logWarning("asana attach skipped", { threadId, cause })),
            Effect.ensuring(Effect.sync(() => active.delete(threadId))),
          ),
        ).pipe(Effect.asVoid);
      });

    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? run(event.threadId)
          : event.type === "thread.deleted"
            ? forget(event.threadId)
            : Effect.void,
      ),
    );
  });

  return { start, consider };
});
