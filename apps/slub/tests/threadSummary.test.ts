import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../server/src/orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../../server/src/serverSettings.ts";
import * as TextGeneration from "../../server/src/textGeneration/TextGeneration.ts";
import { make, readThreadSummary } from "../threadSummaryServer.ts";
import {
  buildSummaryPrompt,
  cleanSummary,
  CONDENSE_ABOVE_CHARS,
  longEnoughToSummarize,
  MAX_SUMMARY_CHARS,
  MAX_TURN_SIDE_CHARS,
  MAX_TURNS_PER_UPDATE,
  needsCondensing,
  selectNewRuns,
  turnsFromMessages,
} from "../threadSummaryContract.ts";

const run = (ordinal: number, status = "completed") => ({ id: `run${ordinal}`, ordinal, status });

it("skips threads with fewer than three completed turns", () => {
  expect(longEnoughToSummarize([run(1), run(2)])).toBe(false);
  expect(longEnoughToSummarize([run(1), run(2), run(3, "running")])).toBe(false);
  expect(longEnoughToSummarize([run(1), run(2), run(3)])).toBe(true);
});

it("selects only completed runs after the stored ordinal, oldest first, capped", () => {
  const runs = [run(5), run(3), run(4, "failed"), run(1), run(2)];
  expect(selectNewRuns(runs, 1).map((r) => r.ordinal)).toEqual([2, 3, 5]);
  const many = Array.from({ length: MAX_TURNS_PER_UPDATE + 5 }, (_, i) => run(i + 1));
  expect(selectNewRuns(many, -1)).toHaveLength(MAX_TURNS_PER_UPDATE);
  expect(selectNewRuns(many, -1)[0]?.ordinal).toBe(1);
});

it("pairs each run's user and assistant text and drops streaming or empty turns", () => {
  const messages = [
    { runId: "run1", role: "user", text: "fix the bug", streaming: false },
    { runId: "run1", role: "assistant", text: "done", streaming: false },
    { runId: "run2", role: "assistant", text: "partial", streaming: true },
    { runId: "run3", role: "user", text: "next", streaming: false },
  ];
  expect(turnsFromMessages([run(1), run(2), run(3)], messages)).toEqual([
    { user: "fix the bug", assistant: "done" },
    { user: "next", assistant: "" },
  ]);
});

it("sends the previous summary and only the new turns, with each side cut", () => {
  const long = "x".repeat(MAX_TURN_SIDE_CHARS * 3);
  const prompt = buildSummaryPrompt({
    previous: "Earlier: built the parser.",
    turns: [{ user: long, assistant: "ok" }],
  });
  expect(prompt).toContain("Earlier: built the parser.");
  expect(prompt).toContain("[…cut…]");
  expect(prompt.length).toBeLessThan(MAX_TURN_SIDE_CHARS * 2 + 2_000);
  expect(buildSummaryPrompt({ previous: null, turns: [] })).toContain("(none yet)");
});

it("asks for a shorter rewrite once the summary is long", () => {
  const long = "y".repeat(CONDENSE_ABOVE_CHARS + 1);
  expect(needsCondensing(long)).toBe(true);
  expect(needsCondensing("short")).toBe(false);
  expect(needsCondensing(null)).toBe(false);
  expect(buildSummaryPrompt({ previous: long, turns: [] })).toContain("has grown long");
});

it("strips fences and never stores more than the cap", () => {
  expect(cleanSummary("```text\nHello\n```")).toBe("Hello");
  expect(cleanSummary("z".repeat(MAX_SUMMARY_CHARS + 500))).toHaveLength(MAX_SUMMARY_CHARS);
});

const threadId = "thread-1";

/** The service over stub stores and a stub model, on an in-memory database. */
function harness(options: {
  readonly settings?: Record<string, unknown>;
  readonly runs: ReadonlyArray<ReturnType<typeof run>>;
  readonly events?: ReadonlyArray<unknown>;
  readonly onGenerate?: (prompt: string) => string;
  readonly onRunsRead?: Effect.Effect<void>;
}) {
  const prompts: Array<string> = [];
  const projections = {
    getThreadRecords: (_id: string, fields: ReadonlyArray<string>, filter?: any) =>
      Effect.gen(function* () {
        const thread = { projectId: "p1", lineage: { relationshipToParent: null } };
        if (fields.includes("runs")) {
          if (options.onRunsRead) yield* options.onRunsRead;
          return { thread, runs: options.runs, messages: [] };
        }
        const wanted = new Set<string>(filter?.messageRunIds ?? []);
        return {
          thread,
          runs: [],
          messages: options.runs.flatMap((r) =>
            wanted.has(r.id)
              ? [
                  { runId: r.id, role: "user", text: `question ${r.ordinal}`, streaming: false },
                  { runId: r.id, role: "assistant", text: `answer ${r.ordinal}`, streaming: false },
                ]
              : [],
          ),
        };
      }),
  };
  const layer = Layer.mergeAll(
    Layer.succeed(Orchestrator.OrchestratorV2, {
      streamDomainEvents: Stream.fromIterable(options.events ?? []),
    } as never),
    Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
    Layer.succeed(ProjectStore.ProjectStoreV2, {
      get: () => Effect.succeed({ _tag: "Some", value: { workspaceRoot: "/work" } }),
    } as never),
    Layer.succeed(ServerSettings.ServerSettingsService, {
      getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, ...options.settings }),
    } as never),
    Layer.succeed(TextGeneration.TextGeneration, {
      generateTranscriptionPostProcessing: (input: { prompt: string }) =>
        Effect.sync(() => {
          prompts.push(input.prompt);
          return { transcription: options.onGenerate?.(input.prompt) ?? "A summary." };
        }),
    } as never),
  ).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));
  return { layer, prompts };
}

it.effect("summarizes a long enough thread, then updates it from only the new turns", () => {
  const runs = [run(1), run(2), run(3)];
  const { layer, prompts } = harness({ runs });
  return Effect.gen(function* () {
    const service = yield* make({ debounce: Duration.zero });
    const first = yield* service.update(threadId as never);
    runs.push(run(4));
    const second = yield* service.update(threadId as never);
    const third = yield* service.update(threadId as never);
    const stored = yield* service.get(threadId as never);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(third).toBe(false);
    expect(stored).toMatchObject({ text: "A summary.", throughRunOrdinal: 4, turnCount: 4 });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("question 1");
    expect(prompts[1]).toContain("A summary.");
    expect(prompts[1]).toContain("question 4");
    expect(prompts[1]).not.toContain("question 1");
  }).pipe(Effect.provide(layer));
});

it.effect("does nothing for a short thread or with summaries switched off", () => {
  const updateOnce = (h: ReturnType<typeof harness>) =>
    Effect.gen(function* () {
      const service = yield* make({ debounce: Duration.zero });
      return yield* service.update(threadId as never);
    }).pipe(Effect.provide(h.layer));
  const short = harness({ runs: [run(1), run(2)] });
  const off = harness({
    runs: [run(1), run(2), run(3)],
    settings: { threadSummariesEnabled: false },
  });
  return Effect.gen(function* () {
    expect(yield* updateOnce(short)).toBe(false);
    expect(yield* updateOnce(off)).toBe(false);
    expect(short.prompts).toEqual([]);
    expect(off.prompts).toEqual([]);
  });
});

it.effect("updates when a run completes", () =>
  Effect.gen(function* () {
    const runs = [run(1), run(2), run(3)];
    const secondPass = yield* Deferred.make<void>();
    let runsReads = 0;
    const { layer } = harness({
      runs,
      events: [{ type: "run.updated", threadId, payload: { id: "run3", status: "completed" } }],
      // The pass after a stored update reads the runs again, which proves the write finished.
      onRunsRead: Effect.suspend(() =>
        ++runsReads === 2 ? Deferred.succeed(secondPass, undefined) : Effect.void,
      ).pipe(Effect.asVoid),
    });
    const stored = yield* Effect.gen(function* () {
      const service = yield* make({ debounce: Duration.zero });
      yield* service.start();
      yield* Deferred.await(secondPass);
      return yield* service.get(threadId as never);
    }).pipe(Effect.provide(layer), Effect.scoped);
    expect(stored).toMatchObject({ text: "A summary.", turnCount: 3 });
  }),
);

it.effect("reads as no summary, enabled, when the database or setting is not in context", () =>
  Effect.gen(function* () {
    expect(yield* readThreadSummary(threadId)).toEqual({ enabled: true, summary: null });
    const { layer } = harness({ runs: [] });
    const withDb = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* readThreadSummary(threadId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    }).pipe(Effect.provide(layer));
    // No table yet: the read still answers.
    expect(withDb.summary).toBeNull();
  }),
);
