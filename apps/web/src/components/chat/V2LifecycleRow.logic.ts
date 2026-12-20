import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const ACTIVE_SUBAGENT_STATUSES = new Set<OrchestrationV2Subagent["status"]>([
  "pending",
  "running",
  "waiting",
]);

/** Claude can reuse resumed agent ids. Active agents supersede outcomes; settled agents must start after notification. */
export function subagentResumedSince(
  agent: Pick<OrchestrationV2Subagent, "status" | "startedAt">,
  notifiedAt: string,
): boolean {
  if (ACTIVE_SUBAGENT_STATUSES.has(agent.status)) return true;
  if (agent.startedAt === null) return false;
  const notifiedAtMillis = Date.parse(notifiedAt);
  return (
    !Number.isNaN(notifiedAtMillis) && DateTime.toEpochMillis(agent.startedAt) > notifiedAtMillis
  );
}

type SwitchRun = {
  readonly id: string;
  readonly ordinal: number;
  readonly providerThreadId: string | null;
  readonly contextHandoffId: string | null;
  readonly modelSelection: { readonly instanceId: string; readonly model: string };
};

/** A model label alone is not evidence that the provider kept the conversation. */
export function modelSwitchContinuity(
  runs: readonly SwitchRun[],
  runId: string | null,
  from: SwitchRun["modelSelection"],
  fresh: boolean,
) {
  if (fresh) return "fresh";
  const current = runs.find((run) => run.id === runId);
  if (!current?.providerThreadId || current.contextHandoffId) return "unknown";
  const previous = runs.find((run) => run.ordinal === current.ordinal - 1);
  if (
    previous?.providerThreadId !== current.providerThreadId ||
    previous.modelSelection.instanceId !== from.instanceId ||
    previous.modelSelection.model !== from.model
  )
    return "unknown";
  return "continued";
}
