import { CommandId, ProjectId, ProviderSessionId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { threadHasUnfinishedWork } from "../server/src/orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../server/src/orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../server/src/project/ManagedProjectFolders.ts";
import * as ProjectService from "../server/src/project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../server/src/project/RepositoryIdentityResolver.ts";
import * as ScheduledTaskService from "../server/src/scheduledTasks/ScheduledTaskService.ts";
import {
  moveMessage,
  needsRepositoryCheck,
  planThreadMove,
  sessionsToDetach,
  SlubThreadMoveError,
  type SlubThreadMoveInput,
  type SlubThreadMoveResult,
} from "./threadMoveContract.ts";

/** The latest move of each thread, so it can be taken back exactly (No project folders too). */
interface MoveRecord {
  readonly fromProjectId: ProjectId;
  readonly fromWorktreePath: string | null;
  readonly fromBranch: string | null;
  readonly toProjectId: ProjectId;
}

/** How often a busy thread is checked, and for how long, before its old session is ended. */
const IDLE_POLL = "10 seconds";
const IDLE_POLL_LIMIT = 6 * 60 * 12;

export class SlubThreadMove extends Context.Service<
  SlubThreadMove,
  {
    /**
     * Moves a thread to another project, keeping its whole history. The project changes at once.
     * A running session keeps the folder it opened in, so when the folder changes, the thread's
     * sessions are ended once it is idle and the next turn resumes the same conversation in the
     * new folder. An agent moving its own thread mid-turn finishes that turn in the old folder.
     */
    readonly move: (
      input: SlubThreadMoveInput,
    ) => Effect.Effect<SlubThreadMoveResult, SlubThreadMoveError>;
  }
>()("@slub/desktop/threadMoveServer/SlubThreadMove") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const random = yield* SecureRandom.SecureRandom;
  const repositories = yield* Effect.serviceOption(
    RepositoryIdentityResolver.RepositoryIdentityResolver,
  );
  const records = new Map<ThreadId, MoveRecord>();

  const fail = (message: string) => new SlubThreadMoveError({ message });
  const failWith = (message: string) => (cause: unknown) =>
    fail(`${message} ${cause instanceof Error ? cause.message : String(cause)}`.trim());
  const newCommandId = (kind: string) =>
    random.uuidV4().pipe(Effect.map((id) => CommandId.make(`slub-thread-move:${kind}:${id}`)));

  const sameRepository = Effect.fn("SlubThreadMove.sameRepository")(function* (
    worktreePath: string,
    workspaceRoot: string,
  ) {
    if (Option.isNone(repositories)) return null;
    const [here, there] = yield* Effect.all([
      repositories.value.resolve(worktreePath),
      repositories.value.resolve(workspaceRoot),
    ]);
    if (here === null || there === null) return null;
    return here.canonicalKey === there.canonicalKey;
  });

  /**
   * Ends the thread's sessions that work in another folder, once nothing is running. Returns
   * false while the thread is busy, true when done or when the thread has moved on since.
   */
  const detachIfIdle = Effect.fn("SlubThreadMove.detachIfIdle")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    cwd: string,
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.deletedAt !== null || shell.projectId !== projectId) return true;
    const state = yield* threads.getThreadRecords(
      threadId,
      ["runs", "runtimeRequests", "providerSessions"],
      { turnItemTypes: [] },
    );
    if (threadHasUnfinishedWork(state) || (shell.pendingBackgroundTasks?.length ?? 0) > 0) {
      return false;
    }
    for (const session of sessionsToDetach(state.providerSessions, cwd)) {
      yield* threads.dispatch({
        type: "provider-session.detach",
        commandId: yield* newCommandId("detach"),
        threadId,
        providerSessionId: ProviderSessionId.make(session.id),
        reason: "Thread moved to another project.",
      });
    }
    return true;
  });

  const detachWhenIdle = Effect.fn("SlubThreadMove.detachWhenIdle")(
    function* (threadId: ThreadId, projectId: ProjectId, cwd: string) {
      for (let attempt = 0; attempt < IDLE_POLL_LIMIT; attempt++) {
        if (yield* detachIfIdle(threadId, projectId, cwd)) return;
        yield* Effect.sleep(IDLE_POLL);
      }
    },
    (effect) => effect.pipe(Effect.ignoreCause({ log: true }), Effect.forkDetach, Effect.asVoid),
  );

  const move: SlubThreadMove["Service"]["move"] = Effect.fn("SlubThreadMove.move")(
    function* (input) {
      const threadId = ThreadId.make(input.threadId);
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(failWith("Could not read the thread.")));
      if (shell === null) return yield* fail("Thread not found.");

      const record = input.undo === true ? records.get(threadId) : undefined;
      if (input.undo === true && (record === undefined || record.toProjectId !== shell.projectId)) {
        return yield* fail("There is no move of this thread to undo.");
      }
      const targetId =
        record !== undefined
          ? record.fromProjectId
          : input.projectId === undefined
            ? undefined
            : ProjectId.make(input.projectId);
      if (targetId === undefined) return yield* fail("Name the project to move the thread to.");

      const readProject = (id: ProjectId) =>
        projects
          .getById(id, { includeDeleted: true })
          .pipe(Effect.mapError(failWith("Could not read the project.")));
      const current = Option.getOrNull(yield* readProject(shell.projectId));
      const target = Option.getOrNull(yield* readProject(targetId));
      const facts = {
        thread: {
          deleted: shell.deletedAt !== null,
          projectId: shell.projectId,
          worktreePath: shell.worktreePath,
          branch: shell.branch,
        },
        current:
          current === null
            ? null
            : {
                workspaceRoot: current.workspaceRoot,
                isScratch: yield* managedFolders.isScratchProject(current.id),
              },
        target:
          target === null
            ? null
            : {
                id: target.id,
                title: target.title,
                workspaceRoot: target.workspaceRoot,
                deleted: target.deletedAt !== null,
                isScratch: yield* managedFolders.isScratchProject(target.id),
              },
        sameRepository: null as boolean | null,
        ...(record === undefined
          ? {}
          : { restore: { worktreePath: record.fromWorktreePath, branch: record.fromBranch } }),
      };
      if (
        record === undefined &&
        facts.target !== null &&
        shell.worktreePath !== null &&
        needsRepositoryCheck(facts)
      ) {
        facts.sameRepository = yield* sameRepository(
          shell.worktreePath,
          facts.target.workspaceRoot,
        );
      }
      const plan = planThreadMove(facts);
      if (!plan.ok) return yield* fail(plan.message);

      yield* scheduledTasks
        .moveThreadTasks({ threadIds: [threadId], projectId: targetId })
        .pipe(Effect.mapError(failWith("Could not move the thread's scheduled tasks.")));
      yield* threads
        .dispatch({
          type: "thread.project.adopt-folder",
          commandId: yield* newCommandId("move"),
          threadId,
          projectId: targetId,
          slubMove: { worktreePath: plan.worktreePath, branch: plan.branch },
        } as unknown as Parameters<typeof threads.dispatch>[0])
        .pipe(
          // Put the tasks back with the thread, which stayed where it was.
          Effect.tapError(() =>
            scheduledTasks
              .moveThreadTasks({ threadIds: [threadId], projectId: shell.projectId })
              .pipe(Effect.ignore),
          ),
          Effect.mapError(failWith("Could not move the thread.")),
        );

      if (record !== undefined) records.delete(threadId);
      else {
        records.set(threadId, {
          fromProjectId: shell.projectId,
          fromWorktreePath: shell.worktreePath,
          fromBranch: shell.branch,
          toProjectId: targetId,
        });
      }

      let folderChange: SlubThreadMoveResult["folderChange"] = "unchanged";
      if (plan.cwdChanges) {
        const done = yield* detachIfIdle(threadId, targetId, plan.toCwd).pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!done) yield* detachWhenIdle(threadId, targetId, plan.toCwd);
        folderChange = done ? "next-turn" : "after-current-turn";
      }
      const title = target?.title ?? targetId;
      return {
        threadId,
        fromProjectId: shell.projectId,
        toProjectId: targetId,
        toProjectTitle: title,
        cwd: plan.toCwd,
        folderChange,
        message: moveMessage({ title, toCwd: plan.toCwd, folderChange }),
      } satisfies SlubThreadMoveResult;
    },
  );

  const service = SlubThreadMove.of({ move });
  liveMove = service;
  return service;
});

/** The runtime's instance, for callers outside its layer (websocket and MCP handlers). */
let liveMove: SlubThreadMove["Service"] | undefined;

export const layer = Layer.effect(SlubThreadMove, make);

/** The websocket method: moves are served by the runtime's single instance, so undo finds them. */
export const slubThreadMoveEffect = Effect.fn("slubThreadMoveEffect")(function* (
  input: SlubThreadMoveInput,
) {
  const service = Option.getOrUndefined(yield* Effect.serviceOption(SlubThreadMove)) ?? liveMove;
  if (service === undefined) {
    return yield* new SlubThreadMoveError({ message: "Moving threads is not available here." });
  }
  return yield* service.move(input);
});
