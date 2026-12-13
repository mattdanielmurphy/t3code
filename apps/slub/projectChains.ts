import type { EnvironmentId, ProjectId, OrchestrationV2Command } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

export function projectChainIds(settings: unknown): readonly string[] {
  const ids = (settings as { slubProjectChainIds?: readonly string[] } | undefined)
    ?.slubProjectChainIds;
  return ids ?? [];
}

type Dispatch = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;

// New MCP tasks arrive as launches with their own worker. A message to an existing
// settled worker may be a callback, even when the sender is another top-level agent.
export function resumesProjectTask(command: Dispatch): boolean {
  return (
    command.createdBy === "user" &&
    command.notification === undefined &&
    command.scheduledTaskId === undefined &&
    command.delegatedCompletion === undefined &&
    command.idleCompaction === undefined &&
    command.senderThreadId === undefined &&
    command.linkedSender === undefined &&
    command.restartContinuationOfRunId === undefined &&
    command.usageLimitContinuationOfRunId === undefined &&
    command.steerFollowUpOfRunId === undefined
  );
}

interface Project {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly isScratch?: boolean;
}
interface Group {
  readonly memberProjects: readonly Project[];
  readonly archived: boolean;
  readonly isScratch?: boolean;
}
export type ProjectChain = {
  readonly key: string;
  readonly project: Project;
  readonly tasks: readonly EnvironmentThreadShell[];
  readonly settled: boolean;
};

function taskTime(thread: EnvironmentThreadShell) {
  // A progress notification can advance both updatedAt and latestUserMessageAt.
  return thread.latestUserAuthoredMessageAt ?? thread.createdAt;
}

function isTask(thread: EnvironmentThreadShell) {
  if (
    thread.archivedAt ||
    thread.delegatedFrom ||
    thread.workflowRun ||
    thread.forkedFrom ||
    thread.lineage.parentThreadId !== null ||
    thread.lineage.sideChat ||
    thread.source.deletedAt ||
    ("slubScheduledOrigin" in thread.source && thread.source.slubScheduledOrigin === true)
  )
    return false;
  if (thread.latestUserAuthoredMessageAt) return true;
  return (
    thread.source.creationSource === "mcp" &&
    thread.source.createdBy === "agent" &&
    thread.latestUserMessageAt !== null
  );
}

export function projectChains(
  groups: readonly Group[],
  configs: ReadonlyMap<EnvironmentId, { readonly settings: unknown }>,
  threads: readonly EnvironmentThreadShell[],
): readonly ProjectChain[] {
  const enabled = new Map<EnvironmentId, Set<string>>();
  for (const [id, config] of configs) {
    const ids = projectChainIds(config.settings);
    if (ids.length) enabled.set(id, new Set(ids));
  }
  if (!enabled.size) return [];
  const index = new Map<string, { project: Project; tasks: EnvironmentThreadShell[] }>();
  for (const group of groups) {
    if (group.archived || group.isScratch) continue;
    for (const project of group.memberProjects) {
      if (!project.isScratch && enabled.get(project.environmentId)?.has(project.id)) {
        index.set(JSON.stringify([project.environmentId, project.id]), { project, tasks: [] });
      }
    }
  }
  if (!index.size) return [];
  const seen = new Set<string>();
  for (const thread of threads) {
    const entry = index.get(JSON.stringify([thread.environmentId, thread.projectId]));
    if (!entry || !isTask(thread)) continue;
    const key = JSON.stringify([thread.environmentId, thread.id]);
    if (!seen.has(key)) {
      seen.add(key);
      entry.tasks.push(thread);
    }
  }
  return Array.from(index, ([key, { project, tasks }]) => {
    tasks.sort((a, b) => taskTime(b).localeCompare(taskTime(a)) || b.id.localeCompare(a.id));
    const settled = tasks.length > 0 && tasks.every((t) => t.settledOverride === "settled");
    return { key, project, tasks, settled };
  });
}

// Keep the real row for anything that needs action or has an operation in progress.
// All tasks stay searchable and addressable by their existing links.
export function ungroupedTasks(
  chains: readonly ProjectChain[],
  active: readonly EnvironmentThreadShell[],
  keep: (thread: EnvironmentThreadShell) => boolean,
) {
  if (!chains.length) return active;
  const grouped = new Set(chains.flatMap((chain) => chain.tasks));
  return active.filter(
    (task) =>
      !grouped.has(task) ||
      keep(task) ||
      task.hasPendingApprovals ||
      task.hasPendingUserInput ||
      task.hasActionableProposedPlan ||
      task.pendingSubagentRequest ||
      task.pendingGuestMessageCount ||
      task.pendingBackgroundTasks.length ||
      task.openQuestions?.length ||
      task.pinnedAt ||
      (task.runtime !== null && task.runtime.status !== "idle") ||
      (task.latestRun && task.latestRun.status !== "completed"),
  );
}
