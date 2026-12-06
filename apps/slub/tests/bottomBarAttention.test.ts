import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as ServerConfig from "../../server/src/config.ts";
import * as ServerEnvironment from "../../server/src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";
import { make } from "../bottomBarAttentionServer.ts";
import {
  attentionOf,
  cleanPreview,
  serializeAttention,
  type AttentionInput,
} from "../bottomBarAttentionCore.ts";

const NOW = 1_800_000_000_000;
const quiet: AttentionInput = {
  threadId: "t1",
  title: "Fix the bug",
  archived: false,
  deleted: false,
  subagent: false,
  delegated: false,
  request: null,
  questions: [],
  status: "completed",
  completedAtMs: NOW - 5_000,
  backgroundWake: false,
  visitedAtMs: NOW - 60_000,
  settledAtMs: null,
};
const context = { environmentId: "env:1", now: NOW, questionsSince: null };

it("lists a finished turn the thread has not been opened since, and links it by scheme", () => {
  expect(attentionOf(quiet, { ...context, replyText: "All done." })).toEqual({
    threadId: "t1",
    environmentId: "env:1",
    title: "Fix the bug",
    kind: "reply",
    word: "DONE",
    since: NOW - 5_000,
    preview: "All done.",
    link: "slubcode://t/env%3A1/t1",
  });
  expect(attentionOf({ ...quiet, status: "failed" }, context)?.word).toBe("FAILED");
});

it("lists nothing for a reply that was opened, a never-opened thread, or a run still going", () => {
  expect(attentionOf({ ...quiet, visitedAtMs: NOW }, context)).toBeNull();
  expect(attentionOf({ ...quiet, visitedAtMs: null }, context)).toBeNull();
  expect(attentionOf({ ...quiet, status: "running" }, context)).toBeNull();
  expect(attentionOf({ ...quiet, status: "cancelled" }, context)).toBeNull();
  expect(attentionOf({ ...quiet, backgroundWake: true }, context)).toBeNull();
});

it("drops what a settle closed, and the routine long-thread offer, but not what came after", () => {
  const asked = { ...quiet, questions: ["Start building the next part?"] };
  expect(attentionOf({ ...asked, settledAtMs: NOW - 1_000 }, context)).toBeNull();
  expect(attentionOf({ ...quiet, settledAtMs: NOW - 1_000 }, context)).toBeNull();
  expect(attentionOf({ ...asked, settledAtMs: NOW - 9_000 }, context)?.kind).toBe("needs-you");
  const request = { kind: "user_input", createdAtMs: NOW - 500 };
  expect(attentionOf({ ...quiet, request, settledAtMs: NOW - 1_000 }, context)?.kind).toBe(
    "needs-you",
  );
  const offer = {
    ...quiet,
    questions: ["This thread is long. Carry what's still open into a new thread?"],
  };
  expect(attentionOf(offer, context)?.kind).toBe("reply");
});

it("dates an open question by the run that asked it, so it survives a server restart", () => {
  const asked = { ...quiet, questions: ["Which one?"] };
  expect(attentionOf(asked, { ...context, questionsSince: NOW })?.since).toBe(NOW - 5_000);
});

it("never lists archived, deleted or subagent threads, nor a delegated thread's replies", () => {
  const waiting = { ...quiet, request: { kind: "user_input", createdAtMs: NOW - 9_000 } };
  expect(attentionOf({ ...waiting, archived: true }, context)).toBeNull();
  expect(attentionOf({ ...waiting, deleted: true }, context)).toBeNull();
  expect(attentionOf({ ...waiting, subagent: true }, context)).toBeNull();
  expect(attentionOf({ ...quiet, delegated: true }, context)).toBeNull();
  expect(attentionOf({ ...waiting, delegated: true }, context)?.kind).toBe("needs-you");
});

it("lists a waiting request or open question as NEEDS you, ahead of a finished reply", () => {
  const approval = attentionOf(
    { ...quiet, request: { kind: "command_execution_approval", createdAtMs: NOW - 9_000 } },
    context,
  );
  expect(approval).toMatchObject({
    kind: "needs-you",
    word: "NEEDS-YOU",
    since: NOW - 9_000,
    preview: "Waiting for your approval",
  });
  const asked = attentionOf(
    { ...quiet, questions: ["**Which** database?", "Second"] },
    { ...context, questionsSince: NOW - 20_000 },
  );
  expect(asked).toMatchObject({
    kind: "needs-you",
    since: NOW - 5_000,
    preview: "Which database?",
  });
  expect(
    attentionOf({ ...quiet, request: { kind: "user_input", createdAtMs: 1 } }, context)?.preview,
  ).toBe("Waiting for your input");
});

it("flattens markdown and cuts long previews", () => {
  expect(cleanPreview("## Done\n\n- fixed `a.ts`\n> quoted")).toBe("Done fixed a.ts quoted");
  const cut = cleanPreview("word ".repeat(100));
  expect(cut.length).toBeLessThanOrEqual(200);
  expect(cut.endsWith("…")).toBe(true);
});

it("serializes oldest first, and identically for the same list", () => {
  const a = attentionOf({ ...quiet, threadId: "a" }, context)!;
  const b = attentionOf({ ...quiet, threadId: "b", completedAtMs: NOW - 9_000 }, context)!;
  const text = serializeAttention([a, b]);
  expect(JSON.parse(text).items.map((i: { threadId: string }) => i.threadId)).toEqual(["b", "a"]);
  expect(JSON.parse(text).version).toBe(1);
  expect(serializeAttention([b, a])).toBe(text);
});

const utc = (ms: number) => DateTime.makeUnsafe(ms);

const shell = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Thread ${id}`,
  archivedAt: null,
  deletedAt: null,
  lineage: { relationshipToParent: null },
  delegatedFrom: null,
  pendingRuntimeRequest: null,
  openQuestions: [],
  status: "completed",
  latestRunId: `${id}-run`,
  latestRunCompletedAt: utc(NOW - 5_000),
  latestRunBackgroundWake: false,
  lastVisitedAt: utc(NOW - 60_000),
  ...overrides,
});

/** The service over stub stores and an in-memory file system: every write lands in `files`. */
function harness(options: {
  readonly shells: Map<string, ReturnType<typeof shell>>;
  readonly events?: ReadonlyArray<unknown>;
  readonly wrote: Deferred.Deferred<void>;
  readonly files: Map<string, string>;
  /** The opening pass sees no threads, so only an event can surface one. */
  readonly emptySnapshot?: boolean;
}) {
  let writes = 0;
  const fileSystem = FileSystem.makeNoop({
    makeDirectory: () => Effect.void,
    writeFileString: (target: string, text: string) =>
      Effect.sync(() => void options.files.set(target, text)),
    rename: (from: string, to: string) =>
      Effect.gen(function* () {
        options.files.set(to, options.files.get(from) ?? "");
        options.files.delete(from);
        writes += 1;
        yield* Deferred.succeed(options.wrote, undefined);
      }),
  });
  const projections = {
    getShellSnapshot: () =>
      Effect.succeed({ threads: options.emptySnapshot ? [] : [...options.shells.values()] }),
    getThreadShell: (id: string) => Effect.succeed(options.shells.get(id) ?? null),
    getThreadRecords: () =>
      Effect.succeed({
        messages: [
          { text: "earlier", streaming: false },
          { text: "The **fix** is in.", streaming: false },
          { text: "partial", streaming: true },
        ],
      }),
  };
  const layer = Layer.mergeAll(
    Layer.succeed(Orchestrator.OrchestratorV2, {
      streamDomainEvents: Stream.fromIterable(options.events ?? []),
    } as never),
    Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
    Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed("env-1"),
    } as never),
    Layer.succeed(ServerConfig.ServerConfig, { baseDir: "/home/.slub" } as never),
    Layer.succeed(FileSystem.FileSystem, fileSystem),
    Path.layer,
  );
  return { layer, writes: () => writes };
}

const attention = "/home/.slub/bottom-bar/attention.json";
const itemsIn = (files: Map<string, string>) =>
  (JSON.parse(files.get(attention) ?? '{"items":[]}').items as Array<Record<string, unknown>>).map(
    (i) => `${i.kind}:${i.threadId}:${i.preview}`,
  );

it.effect("writes what already waits when the server starts, and nothing for quiet threads", () =>
  Effect.gen(function* () {
    const files = new Map<string, string>();
    const wrote = yield* Deferred.make<void>();
    const { layer } = harness({
      files,
      wrote,
      shells: new Map([
        [
          "a",
          shell("a", { pendingRuntimeRequest: { kind: "user_input", createdAt: utc(NOW - 1) } }),
        ],
        ["b", shell("b")],
        ["c", shell("c", { lastVisitedAt: utc(NOW) })],
        ["d", shell("d", { archivedAt: utc(NOW - 3) })],
      ]),
    });
    yield* Effect.gen(function* () {
      const service = yield* make({ debounce: Duration.zero });
      yield* service.start();
      yield* Deferred.await(wrote);
    }).pipe(Effect.provide(layer), Effect.scoped);
    expect(itemsIn(files)).toEqual([
      "reply:b:The fix is in.",
      "needs-you:a:Waiting for your input",
    ]);
    expect(files.has(`${attention}.tmp`)).toBe(false);
  }),
);

it.effect("drops a thread once it is opened or answered, and rewrites only on a change", () =>
  Effect.gen(function* () {
    const files = new Map<string, string>();
    const wrote = yield* Deferred.make<void>();
    const shells = new Map([["b", shell("b")]]);
    const { layer, writes } = harness({ files, wrote, shells });
    yield* Effect.gen(function* () {
      const service = yield* make({ debounce: Duration.zero });
      yield* service.reconcile();
      expect(itemsIn(files)).toEqual(["reply:b:The fix is in."]);
      expect(writes()).toBe(1);
      // Nothing changed: the file is left alone.
      yield* service.refresh("b" as never);
      expect(writes()).toBe(1);
      // Opened in Slub Code: its last visit passes the reply.
      shells.set("b", shell("b", { lastVisitedAt: utc(NOW) }));
      yield* service.refresh("b" as never);
      expect(itemsIn(files)).toEqual([]);
      expect(writes()).toBe(2);
      // A new question lists it again; deleting the thread drops it.
      shells.set(
        "b",
        shell("b", { pendingRuntimeRequest: { kind: "user_input", createdAt: utc(NOW) } }),
      );
      yield* service.refresh("b" as never);
      expect(itemsIn(files)).toEqual(["needs-you:b:Waiting for your input"]);
      shells.delete("b");
      yield* service.refresh("b" as never);
      expect(itemsIn(files)).toEqual([]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("looks again at a thread when one of its events arrives", () =>
  Effect.gen(function* () {
    const files = new Map<string, string>();
    const wrote = yield* Deferred.make<void>();
    const { layer } = harness({
      files,
      wrote,
      emptySnapshot: true,
      shells: new Map([["z", shell("z")]]),
      events: [
        { type: "message.updated", threadId: "z", payload: {} },
        { type: "run.updated", threadId: "z", payload: {} },
      ],
    });
    yield* Effect.gen(function* () {
      const service = yield* make({ debounce: Duration.zero });
      yield* service.start();
      yield* Deferred.await(wrote);
    }).pipe(Effect.provide(layer), Effect.scoped);
    expect(itemsIn(files)).toEqual(["reply:z:The fix is in."]);
  }),
);
