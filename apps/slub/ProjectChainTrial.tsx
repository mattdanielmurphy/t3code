import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../web/src/hooks/useSettings";
import { useEnvironmentScope } from "../web/src/state/session";
import { Switch } from "../web/src/components/ui/switch";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { projectChainIds, type ProjectChain } from "./projectChains.ts";

export function ProjectChainSetting({
  project,
}: {
  project: { environmentId: EnvironmentId; id: ProjectId };
}) {
  const gt = useGT();
  const ids = useEnvironmentSettings(project.environmentId, projectChainIds);
  const update = useUpdateEnvironmentSettings(project.environmentId) as (patch: {
    slubProjectChainIds: readonly string[];
  }) => void;
  const editable = useEnvironmentScope(project.environmentId, AuthSettingsWriteScope);
  const title = gt("One project chain");
  return (
    <SettingsRow
      title={title}
      description={gt(
        "Trial. Keep this project in the sidebar after settling. Open its latest task or choose an earlier one. Each task keeps its own session.",
      )}
      control={
        <Switch
          aria-label={title}
          disabled={!editable}
          checked={ids.includes(project.id)}
          onCheckedChange={(checked) =>
            update({
              slubProjectChainIds: checked
                ? [...new Set([...ids, project.id])]
                : ids.filter((id) => id !== project.id),
            })
          }
        />
      }
    />
  );
}

export function ProjectChainRow({
  chain,
  open,
  start,
}: {
  chain: ProjectChain;
  open: (ref: { environmentId: EnvironmentId; threadId: ThreadId }) => void;
  start: (ref: { environmentId: EnvironmentId; projectId: ProjectId }) => void;
}) {
  const gt = useGT();
  const { project, tasks, settled } = chain;
  const [expanded, setExpanded] = useState(false);
  const head = tasks.find((task) => task.settledOverride !== "settled") ?? tasks[0];
  const visit = (threadId: ThreadId) => open({ threadId, environmentId: project.environmentId });
  return (
    <li className="list-none" data-testid="project-chain">
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) py-1 text-left text-sm hover:bg-sidebar-row-hover"
        onClick={() =>
          head
            ? visit(head.id)
            : start({ environmentId: project.environmentId, projectId: project.id })
        }
      >
        <span className="min-w-0 flex-1 truncate font-medium">{project.title}</span>
        {settled && <span className="text-xs text-sidebar-muted-foreground">{gt("Settled")}</span>}
      </button>
      {head && (
        <details
          onToggle={(event) => setExpanded(event.currentTarget.open)}
          className="px-(--sidebar-row-content-inset) text-xs text-sidebar-muted-foreground"
        >
          <summary className="cursor-pointer truncate" aria-label={gt("Task history")}>
            {head.title}
          </summary>
          {expanded &&
            tasks.map((task) => (
              <button
                type="button"
                key={task.id}
                className="block w-full truncate rounded-(--control-radius) px-2 py-1 text-left hover:bg-sidebar-row-hover"
                onClick={() => visit(task.id)}
              >
                {task.title}
              </button>
            ))}
        </details>
      )}
    </li>
  );
}
