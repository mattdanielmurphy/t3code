import {
  isDelegatedAppThread,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FiberMap from "effect/FiberMap";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../server/src/config.ts";
import * as ServerEnvironment from "../server/src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../server/src/orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../server/src/serverActivation.ts";
import {
  attentionOf,
  serializeAttention,
  type AttentionInput,
  type AttentionItem,
} from "./bottomBarAttentionCore.ts";

/**
 * Waits this long after a thread changes before looking at it again. A reply that lands while the
 * thread is open is marked visited right after, and should never reach the bar.
 */
const DEFAULT_DEBOUNCE = Duration.seconds(2);

const toMs = (value: DateTime.Utc | null | undefined) =>
  value == null ? null : DateTime.toEpochMillis(value);

function inputOf(shell: OrchestrationV2ThreadShell): AttentionInput {
  return {
    threadId: shell.id,
    title: shell.title,
    archived: shell.archivedAt !== null,
    deleted: shell.deletedAt !== null,
    subagent: shell.lineage.relationshipToParent === "subagent",
    delegated: isDelegatedAppThread(shell),
    request:
      shell.pendingRuntimeRequest === null
        ? null
        : {
            kind: shell.pendingRuntimeRequest.kind,
            createdAtMs: DateTime.toEpochMillis(shell.pendingRuntimeRequest.createdAt),
          },
    questions: (shell.openQuestions ?? []).map((question) => question.text),
    status: shell.status,
    completedAtMs: toMs(shell.latestRunCompletedAt),
    backgroundWake: shell.latestRunBackgroundWake === true,
    visitedAtMs: toMs(shell.lastVisitedAt),
    settledAtMs: toMs(shell.settledAt),
  };
}

/** The thread events that can change whether a thread wants attention. Message deltas are not among them. */
const wantsRefresh = (type: string) =>
  type.startsWith("thread.") || type === "run.updated" || type === "runtime-request.updated";

/**
 * Keeps `<home>/bottom-bar/attention.json` listing the threads that wait on the user or hold an
 * unseen reply, for the Mac's Bottom Bar to show. The server is the one place that knows both
 * pending requests and each thread's last visit, so the bar never has to guess from transcripts.
 * Written only when the list changes; a thread is re-read only on its own events.
 */
export const make = Effect.fn("SlubBottomBarAttention.make")(function* (
  options: { readonly debounce?: Duration.Duration } = {},
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const debounce = options.debounce ?? DEFAULT_DEBOUNCE;
  const directory = path.join(config.baseDir, "bottom-bar");
  const file = path.join(directory, "attention.json");

  const items = new Map<string, AttentionItem>();
  const writeLock = yield* Semaphore.make(1);
  let written: string | null = null;

  const flush = writeLock
    .withPermits(1)(
      Effect.gen(function* () {
        const text = serializeAttention(items.values());
        if (text === written) return;
        yield* fs.makeDirectory(directory, { recursive: true });
        // Rename, so the watcher never reads half a file.
        yield* fs.writeFileString(`${file}.tmp`, text);
        yield* fs.rename(`${file}.tmp`, file);
        written = text;
      }),
    )
    .pipe(
      Effect.catch((cause) => Effect.logWarning("bottom bar attention not written", { cause })),
    );

  const replyPreview = (shell: OrchestrationV2ThreadShell) =>
    shell.latestRunId === null
      ? Effect.succeed("")
      : projections
          .getThreadRecords(shell.id, ["messages"], {
            messageRunIds: [shell.latestRunId],
            messageRoles: ["assistant"],
          })
          .pipe(
            Effect.map(
              (records) => records.messages.filter((m) => !m.streaming).at(-1)?.text ?? "",
            ),
            Effect.orElseSucceed(() => ""),
          );

  /** Folds one thread's current state into the list. Does not write. */
  const settle = Effect.fn("SlubBottomBarAttention.settle")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    const environmentId = yield* environment.getEnvironmentId;
    const previous = items.get(shell.id);
    const context = {
      environmentId,
      now: DateTime.toEpochMillis(yield* DateTime.now),
      questionsSince: previous?.kind === "needs-you" ? previous.since : null,
    };
    const input = inputOf(shell);
    let item = attentionOf(input, context);
    if (item?.kind === "reply") {
      // The same reply keeps its preview; a new one reads the message once.
      const replyText =
        previous?.kind === "reply" && previous.since === item.since
          ? previous.preview
          : yield* replyPreview(shell);
      item = attentionOf(input, { ...context, replyText });
    }
    if (item === null) items.delete(shell.id);
    else items.set(shell.id, item);
  });

  const refresh = Effect.fn("SlubBottomBarAttention.refresh")(function* (threadId: ThreadId) {
    const shell = yield* projections.getThreadShell(threadId);
    if (shell === null) items.delete(threadId);
    else yield* settle(shell);
    yield* flush;
  });

  /** One pass over every active thread, so what was waiting before the server started shows too. */
  const reconcile = Effect.fn("SlubBottomBarAttention.reconcile")(function* () {
    const snapshot = yield* projections.getShellSnapshot({ location: "active" });
    yield* Effect.forEach(snapshot.threads, (shell) => settle(shell), { discard: true });
    yield* flush;
  });

  const start = Effect.fn("SlubBottomBarAttention.start")(function* () {
    const workers = yield* FiberMap.make<ThreadId>();
    // One look per thread at a time; an event that arrives meanwhile is picked up by its next pass.
    const active = new Set<ThreadId>();
    const dirty = new Set<ThreadId>();

    const worker = Effect.fn("SlubBottomBarAttention.worker")(function* (threadId: ThreadId) {
      do {
        yield* Effect.sleep(debounce);
        dirty.delete(threadId);
        yield* refresh(threadId).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("bottom bar attention skipped", { threadId, cause }),
          ),
        );
      } while (dirty.has(threadId));
    });

    const onChanged = (threadId: ThreadId) =>
      Effect.suspend(() => {
        if (active.has(threadId)) {
          dirty.add(threadId);
          return Effect.void;
        }
        active.add(threadId);
        return FiberMap.run(
          workers,
          threadId,
          worker(threadId).pipe(Effect.ensuring(Effect.sync(() => active.delete(threadId)))),
        ).pipe(Effect.asVoid);
      });

    // The stream first, so nothing that changes during the opening pass is missed.
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        wantsRefresh(event.type) ? onChanged(event.threadId) : Effect.void,
      ),
    );
    yield* forkParked(
      reconcile().pipe(
        Effect.catch((cause) =>
          Effect.logWarning("bottom bar attention not reconciled", { cause }),
        ),
      ),
    );
  });

  return { start, refresh, reconcile, file };
});
