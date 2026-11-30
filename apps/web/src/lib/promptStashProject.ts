import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

/** The key a stash is filed under: the sidebar's logical project, or null with no project. */
export function resolveStashProjectKey(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly groupingSettings: ProjectGroupingSettings;
}): string | null {
  if (!input.projectId) return null;
  const project = input.projects.find(
    (candidate) =>
      candidate.id === input.projectId && candidate.environmentId === input.environmentId,
  );
  return project
    ? deriveLogicalProjectKeyFromSettings(project, input.groupingSettings)
    : scopedProjectKey(scopeProjectRef(input.environmentId, input.projectId));
}
