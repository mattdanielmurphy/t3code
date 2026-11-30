import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import type { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Orchestrator from "../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../server/src/orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../server/src/orchestration-v2/ProjectStore.ts";
import { forkParked } from "../server/src/serverActivation.ts";
import * as ServerSettings from "../server/src/serverSettings.ts";
import * as TextGeneration from "../server/src/textGeneration/TextGeneration.ts";
import {
  buildSummaryPrompt,
  cleanSummary,
  longEnoughToSummarize,
  selectNewRuns,
  SlubThreadSummaryError,
  turnsFromMessages,
  type SlubThreadSummary,
  type SlubThreadSummaryInput,
  type SlubThreadSummaryResult,
} from "./threadSummaryContract.ts";

/** Waits this long after a turn settles, so a quick follow-up turn is summarized once. */
const DEFAULT_DEBOUNCE = Duration.seconds(5);
/** After an update finishes with newer turns waiting, it runs again, this many times at most. */
const MAX_CATCH_UP_PASSES = 3;

// The setting is added to the settings schema by the overlay, so the unmodified source this file
// typechecks against does not know it. Summaries are on unless someone turns them off.
function summariesEnabled(settings: unknown): boolean {
  return (
    (settings as { readonly threadSummariesEnabled?: boolean }).threadSummariesEnabled !== false
  );
}

const ensureTable = Effect.fn("SlubThreadSummary.ensureTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS slub_thread_summaries (
      thread_id TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      through_run_ordinal INTEGER NOT NULL,
      turn_count INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});

type SummaryRow = {
  readonly summary: string;
  readonly through_run_ordinal: number;
  readonly turn_count: number;
  readonly updated_at: string;
};

const readStored = Effect.fn("SlubThreadSummary.readStored")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<SummaryRow>`
    SELECT summary, through_run_ordinal, turn_count, updated_at
    FROM slub_thread_summaries WHERE thread_id = ${threadId}
  `;
  const row = rows[0];
  return row === undefined
    ? null
    : ({
        text: row.summary,
        throughRunOrdinal: row.through_run_ordinal,
        turnCount: row.turn_count,
        updatedAt: row.updated_at,
      } satisfies SlubThreadSummary);
});

/**
 * The stored summary of a thread, or null. Works for the websocket method and the agent read
 * without either needing the reactor's service: both degrade to "no summary" when the database
 * or the setting is not in their context.
 */
export const readThreadSummary = Effect.fn("SlubThreadSummary.read")(function* (threadId: string) {
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  if (Option.isNone(sql)) return { enabled: true, summary: null } satisfies SlubThreadSummaryResult;
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const enabled = Option.isNone(settings)
    ? true
    : summariesEnabled(yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => ({}))));
  const summary = yield* readStored(threadId).pipe(
    Effect.provideService(SqlClient.SqlClient, sql.value),
    // A server that has not created the table yet simply has no summary.
    Effect.orElseSucceed(() => null),
  );
  return { enabled, summary } satisfies SlubThreadSummaryResult;
});

/** The websocket method. */
export const slubThreadSummaryEffect = Effect.fn("SlubThreadSummary.rpc")(function* (
  input: SlubThreadSummaryInput,
) {
  return yield* readThreadSummary(input.threadId).pipe(
    Effect.mapError(
      (cause) =>
        new SlubThreadSummaryError({ message: `Could not read the summary: ${String(cause)}` }),
    ),
  );
});

export const make = Effect.fn("SlubThreadSummary.make")(function* (
  options: { readonly debounce?: Duration.Duration } = {},
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const sql = yield* SqlClient.SqlClient;
  yield* ensureTable().pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const debounce = options.debounce ?? DEFAULT_DEBOUNCE;

  /** Folds the turns since the stored summary into it. Returns whether it stored a new one. */
  const update = Effect.fn("SlubThreadSummary.update")(function* (threadId: ThreadId) {
    const settings = yield* serverSettings.getSettings;
    if (!summariesEnabled(settings)) return false;

    const withRuns = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["completed"],
    });
    if (withRuns.thread.lineage.relationshipToParent === "subagent") return false;
    if (!longEnoughToSummarize(withRuns.runs)) return false;

    const previous = yield* readStored(threadId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const newRuns = selectNewRuns(withRuns.runs, previous?.throughRunOrdinal ?? -1);
    const last = newRuns.at(-1);
    if (last === undefined) return false;

    const withMessages = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageRunIds: newRuns.map((run) => run.id),
      messageRoles: ["user", "assistant"],
    });
    const turns = turnsFromMessages(newRuns, withMessages.messages);
    if (turns.length === 0) return false;

    const project = yield* projects.get(withRuns.thread.projectId);
    if (Option.isNone(project)) return false;
    const resolved = resolveProjectSettings(settings, withRuns.thread.projectId).settings;
    const result = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd: project.value.workspaceRoot,
      prompt: buildSummaryPrompt({ previous: previous?.text ?? null, turns }),
      modelSelection: resolved.textGenerationModelSelection,
    });
    const text = cleanSummary(result.transcription);
    if (text === "") return false;

    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
        INSERT INTO slub_thread_summaries
          (thread_id, summary, through_run_ordinal, turn_count, updated_at)
        VALUES (${threadId}, ${text}, ${last.ordinal}, ${(previous?.turnCount ?? 0) + newRuns.length}, ${updatedAt})
        ON CONFLICT(thread_id) DO UPDATE SET
          summary = excluded.summary,
          through_run_ordinal = excluded.through_run_ordinal,
          turn_count = excluded.turn_count,
          updated_at = excluded.updated_at
      `;
    return true;
  });

  const forget = (threadId: ThreadId) =>
    sql`DELETE FROM slub_thread_summaries WHERE thread_id = ${threadId}`.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("thread summary delete failed", { threadId, cause }),
      ),
    );

  const get = Effect.fn("SlubThreadSummary.get")(function* (threadId: ThreadId) {
    return yield* readStored(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  });

  const start = Effect.fn("SlubThreadSummary.start")(function* () {
    const workers = yield* FiberMap.make<ThreadId>();
    // One update per thread at a time; a turn that settles meanwhile is picked up by its next pass.
    const active = new Set<ThreadId>();
    const dirty = new Set<ThreadId>();

    const worker = Effect.fn("SlubThreadSummary.worker")(
      function* (threadId: ThreadId) {
        yield* Effect.sleep(debounce);
        for (let pass = 0; pass < MAX_CATCH_UP_PASSES; pass++) {
          dirty.delete(threadId);
          const changed = yield* update(threadId);
          if (!changed && !dirty.has(threadId)) return;
        }
      },
      (effect, threadId) =>
        effect.pipe(
          Effect.catch((cause) => Effect.logWarning("thread summary skipped", { threadId, cause })),
          Effect.ensuring(Effect.sync(() => active.delete(threadId))),
        ),
    );

    const onSettled = (threadId: ThreadId) =>
      Effect.suspend(() => {
        if (active.has(threadId)) {
          dirty.add(threadId);
          return Effect.void;
        }
        active.add(threadId);
        return FiberMap.run(workers, threadId, worker(threadId)).pipe(Effect.asVoid);
      });

    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? onSettled(event.threadId)
          : event.type === "thread.deleted"
            ? forget(event.threadId)
            : Effect.void,
      ),
    );
  });

  return { start, update, get };
});
