import { describe, expect, it } from "vite-plus/test";
import {
  moveMessage,
  planThreadMove,
  sessionsToDetach,
  type ThreadMoveFacts,
} from "../threadMoveContract.ts";

const facts = (overrides: Partial<ThreadMoveFacts> = {}): ThreadMoveFacts => ({
  thread: { deleted: false, projectId: "a", worktreePath: null, branch: "main" },
  current: { workspaceRoot: "/a", isScratch: false },
  target: { id: "b", title: "Bee", workspaceRoot: "/b", deleted: false, isScratch: false },
  sameRepository: null,
  ...overrides,
});

describe("planning a thread move", () => {
  it("moves a project-root thread into the target root", () => {
    expect(planThreadMove(facts())).toEqual({
      ok: true,
      worktreePath: null,
      branch: null,
      fromCwd: "/a",
      toCwd: "/b",
      cwdChanges: true,
    });
  });

  it("moves a No project thread out of its scratch folder", () => {
    const plan = planThreadMove(
      facts({
        thread: { deleted: false, projectId: "s", worktreePath: "/s/2026-notes", branch: null },
        current: { workspaceRoot: "/s", isScratch: true },
      }),
    );
    expect(plan).toMatchObject({ ok: true, worktreePath: null, toCwd: "/b", cwdChanges: true });
  });

  it("keeps a git worktree and branch within the same repository", () => {
    const plan = planThreadMove(
      facts({
        thread: { deleted: false, projectId: "a", worktreePath: "/wt/x", branch: "feat" },
        sameRepository: true,
      }),
    );
    expect(plan).toMatchObject({
      ok: true,
      worktreePath: "/wt/x",
      branch: "feat",
      cwdChanges: false,
    });
  });

  it("refuses a git worktree thread moving to another repository", () => {
    for (const sameRepository of [false, null]) {
      const plan = planThreadMove(
        facts({
          thread: { deleted: false, projectId: "a", worktreePath: "/wt/x", branch: "feat" },
          sameRepository,
        }),
      );
      expect(plan).toEqual({
        ok: false,
        message:
          "This thread works in a git worktree of another repository, so it cannot move to Bee. Start a new thread there instead.",
      });
    }
  });

  it("refuses deleted threads, missing projects, the same project and No project", () => {
    expect(planThreadMove(facts({ thread: { ...facts().thread, deleted: true } }))).toMatchObject({
      ok: false,
      message: "This thread is deleted.",
    });
    expect(planThreadMove(facts({ target: null }))).toMatchObject({
      message: "That project no longer exists.",
    });
    expect(planThreadMove(facts({ thread: { ...facts().thread, projectId: "b" } }))).toMatchObject({
      message: "The thread is already in Bee.",
    });
    expect(
      planThreadMove(facts({ target: { ...facts().target!, isScratch: true } })),
    ).toMatchObject({ ok: false, message: expect.stringContaining("No project") });
  });

  it("an undo restores the recorded folder, even into No project", () => {
    const plan = planThreadMove(
      facts({
        target: { ...facts().target!, isScratch: true },
        restore: { worktreePath: "/s/2026-notes", branch: null },
      }),
    );
    expect(plan).toMatchObject({ ok: true, worktreePath: "/s/2026-notes", toCwd: "/s/2026-notes" });
  });
});

describe("after a move", () => {
  it("ends only live sessions that work in another folder", () => {
    const sessions = [
      { id: "1", status: "ready", cwd: "/a" },
      { id: "2", status: "running", cwd: "/b" },
      { id: "3", status: "stopped", cwd: "/a" },
      { id: "4", status: "error", cwd: "/a" },
      { id: "5", status: "waiting", cwd: "/a" },
    ];
    expect(sessionsToDetach(sessions, "/b").map((session) => session.id)).toEqual(["1", "5"]);
  });

  it("says when the new folder takes effect", () => {
    expect(moveMessage({ title: "Bee", toCwd: "/b", folderChange: "next-turn" })).toBe(
      "Moved to Bee. The next turn starts in /b.",
    );
    expect(
      moveMessage({ title: "Bee", toCwd: "/b", folderChange: "after-current-turn" }),
    ).toContain("This turn finishes in the old folder");
  });
});
