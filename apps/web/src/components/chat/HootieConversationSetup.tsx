import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  CommandId,
  HOOTIE_CONVERSATION_THREAD_ID,
  type ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";

// A stable ID gives a repeated setup or two simultaneous clicks the same destination.
const threadId = HOOTIE_CONVERSATION_THREAD_ID;

export function HootieConversationSetup({
  environmentId,
  projectId,
  modelSelection,
  onCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly modelSelection: ModelSelection;
  readonly onCreated: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canCreate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const conversation = useEnvironmentSettings(
    environmentId,
    (settings) => settings.hootieConversation,
  );
  const pilot = useEnvironmentSettings(environmentId, (settings) => settings.hootiePilot);
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: true });
  const save = useAtomCommand(serverEnvironment.updateSettings, {
    label: "Save Hootie conversation",
  });
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  if (!canConfigure || !canCreate || conversation != null || pilot?.clientSessionIds.length !== 1) {
    return null;
  }
  const clientSessionId = pilot.clientSessionIds[0];
  if (!clientSessionId || pilot.threadIds.includes(threadId)) return null;

  return (
    <div className="mb-2 flex justify-end">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={saving}
        onClick={async () => {
          if (inFlight.current) return;
          inFlight.current = true;
          setSaving(true);
          try {
            const created = await create({
              environmentId,
              input: {
                threadId,
                commandId: CommandId.make(`create:${threadId}`),
                projectId,
                title: gt("Hootie conversation"),
                modelSelection,
                runtimeMode: "approval-required",
                interactionMode: "default",
                branch: null,
                worktreePath: null,
              },
            });
            if (created._tag !== "Success") return;
            const bound = await save({
              environmentId,
              input: { patch: { hootieConversation: { threadId, clientSessionId } } },
            });
            if (bound._tag === "Success") onCreated(threadId);
          } finally {
            inFlight.current = false;
            setSaving(false);
          }
        }}
      >
        <T>Start private Hootie conversation</T>
      </Button>
    </div>
  );
}
