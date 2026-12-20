import { msg } from "gt-react";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import {
  hasUnseenRunFailure,
  effectiveSnoozed,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion, resolveSidebarThreadStatus } from "../Sidebar.logic";

export const TASK_STATUS_LABELS = {
  "needs-you": msg("Needs you"),
  working: msg("Working"),
  waiting: msg("Waiting"),
  scheduled: msg("Scheduled"),
  open: msg("Open"),
  done: msg("Done"),
  archived: msg("Archived"),
};

export type TaskStatus = keyof typeof TASK_STATUS_LABELS;

export function taskStatus(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  now: string,
): TaskStatus {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return "archived";
  if (effectiveSnoozed(thread, { now })) return "waiting";

  const signal = resolveSidebarThreadStatus(thread);
  if (
    signal === "approval" ||
    signal === "input" ||
    signal === "request" ||
    (thread.openQuestions?.length ?? 0) > 0
  ) {
    return "needs-you";
  }
  if (thread.runtime?.status === "queued" || thread.blockedOnThreadWait) return "waiting";
  if (signal === "working" || signal === "preparing") return "working";
  const visited = { ...thread, lastVisitedAt };
  if (hasUnseenRunFailure(visited)) return "needs-you";
  if (
    thread.pullRequests.some(
      (pr) =>
        (pr.watch?.checksPending === true || pr.watch?.until === "merged") &&
        pr.snapshot?.state !== "closed" &&
        pr.snapshot?.state !== "merged",
    ) ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)
  ) {
    return "waiting";
  }

  const finished = thread.latestRun?.status === "completed";
  if (finished && (lastVisitedAt === undefined || hasUnseenCompletion(visited))) return "done";
  if (thread.settledOverride === "settled" || thread.settledAt !== null) return "archived";
  if (finished && thread.settledOverride !== "active") return "archived";
  return "open";
}
