import * as Schema from "effect/Schema";

export class SlubThreadMoveError extends Schema.TaggedError<SlubThreadMoveError>()(
  "SlubThreadMoveError",
  { message: Schema.String },
) {}

/** Move a thread to another project, or (`undo: true`) take its latest move back. */
export const SlubThreadMoveInput = Schema.Struct({
  threadId: Schema.String,
  /** The project to move to; ignored with `undo`. */
  projectId: Schema.optional(Schema.String),
  undo: Schema.optional(Schema.Boolean),
});
export type SlubThreadMoveInput = typeof SlubThreadMoveInput.Type;

export const SlubThreadMoveResult = Schema.Struct({
  threadId: Schema.String,
  fromProjectId: Schema.String,
  toProjectId: Schema.String,
  toProjectTitle: Schema.String,
  /** The folder the thread's next turn works in. */
  cwd: Schema.String,
  /**
   * When the new folder takes effect. `unchanged`: same folder. `next-turn`: the next turn starts
   * there. `after-current-turn`: the thread is busy; it finishes in the old folder first.
   */
  folderChange: Schema.Literals(["unchanged", "next-turn", "after-current-turn"]),
  /** One plain sentence for the user. */
  message: Schema.String,
});
export type SlubThreadMoveResult = typeof SlubThreadMoveResult.Type;

/** What the planner needs to know about the thread and the two projects. */
export interface ThreadMoveFacts {
  readonly thread: {
    readonly deleted: boolean;
    readonly projectId: string;
    readonly worktreePath: string | null;
    readonly branch: string | null;
  };
  /** The thread's current project, or null if it is gone. */
  readonly current: {
    readonly workspaceRoot: string;
    readonly isScratch: boolean;
  } | null;
  readonly target: {
    readonly id: string;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly deleted: boolean;
    readonly isScratch: boolean;
  } | null;
  /**
   * Whether the thread's git worktree belongs to the target project's repository. Only asked for
   * a worktree thread of a real project; null when unknown.
   */
  readonly sameRepository: boolean | null;
  /** An undo restores the exact folder and branch recorded at the move, even into No project. */
  readonly restore?: {
    readonly worktreePath: string | null;
    readonly branch: string | null;
  };
}

export type ThreadMovePlan =
  | { readonly ok: false; readonly message: string }
  | {
      readonly ok: true;
      readonly worktreePath: string | null;
      readonly branch: string | null;
      readonly fromCwd: string | null;
      readonly toCwd: string;
      readonly cwdChanges: boolean;
    };

/** Whether a thread of this kind needs the same-repository answer before it can be planned. */
export function needsRepositoryCheck(facts: Pick<ThreadMoveFacts, "thread" | "current">): boolean {
  return facts.thread.worktreePath !== null && facts.current !== null && !facts.current.isScratch;
}

/**
 * Decides where a moved thread works. A No project thread, or one working in its project's root,
 * lands in the target project's root. A git-worktree thread keeps its worktree and branch, which
 * only makes sense when the target project is the same repository; otherwise it is refused.
 */
export function planThreadMove(facts: ThreadMoveFacts): ThreadMovePlan {
  const refuse = (message: string): ThreadMovePlan => ({ ok: false, message });
  const { thread, current, target } = facts;
  if (thread.deleted) return refuse("This thread is deleted.");
  if (target === null || target.deleted) return refuse("That project no longer exists.");
  if (target.id === thread.projectId) return refuse(`The thread is already in ${target.title}.`);
  const fromCwd = thread.worktreePath ?? current?.workspaceRoot ?? null;
  const finish = (worktreePath: string | null, branch: string | null): ThreadMovePlan => {
    const toCwd = worktreePath ?? target.workspaceRoot;
    return { ok: true, worktreePath, branch, fromCwd, toCwd, cwdChanges: toCwd !== fromCwd };
  };
  if (facts.restore !== undefined) return finish(facts.restore.worktreePath, facts.restore.branch);
  if (target.isScratch) {
    return refuse(
      "Threads cannot be moved into No project. Undo a move right after it, or start a new thread there.",
    );
  }
  if (needsRepositoryCheck(facts)) {
    if (facts.sameRepository !== true) {
      return refuse(
        `This thread works in a git worktree of another repository, so it cannot move to ${target.title}. Start a new thread there instead.`,
      );
    }
    return finish(thread.worktreePath, thread.branch);
  }
  // A No project folder or the old project's root: the next turn starts in the new root.
  return finish(null, null);
}

/** The one sentence the user and the calling agent read. */
export function moveMessage(input: {
  readonly title: string;
  readonly toCwd: string;
  readonly folderChange: SlubThreadMoveResult["folderChange"];
}): string {
  switch (input.folderChange) {
    case "unchanged":
      return `Moved to ${input.title}. The thread keeps working in ${input.toCwd}.`;
    case "next-turn":
      return `Moved to ${input.title}. The next turn starts in ${input.toCwd}.`;
    case "after-current-turn":
      return `Moved to ${input.title}. This turn finishes in the old folder; the next turn starts in ${input.toCwd}.`;
  }
}

/** The provider sessions to end so the next turn opens in the thread's new folder. */
export function sessionsToDetach<Session extends { readonly status: string; readonly cwd: string }>(
  sessions: ReadonlyArray<Session>,
  cwd: string,
): ReadonlyArray<Session> {
  return sessions.filter(
    (session) => session.status !== "stopped" && session.status !== "error" && session.cwd !== cwd,
  );
}
