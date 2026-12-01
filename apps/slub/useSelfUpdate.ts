import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { ensureLocalApi } from "../web/src/localApi";
import { m } from "../web/src/i18n/messages";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { selfUpdatePresentation, type SelfUpdateStatus } from "./selfUpdateContract.ts";

type Input = { readonly environmentId: EnvironmentId; readonly input: Record<string, never> };
// Commands injected by the overlay are absent from the untransformed upstream types.
const commands = serverEnvironment as unknown as {
  slubSelfUpdateStatus: AtomCommand<Input, SelfUpdateStatus | null, unknown>;
  slubSelfUpdateInstall: AtomCommand<Input, boolean, unknown>;
};

export function selfUpdateTooltip(status: SelfUpdateStatus | null): string | null {
  switch (status?.state) {
    case "building":
      return m(msg("Building a Slub Code update…"));
    case "waiting":
      return m(
        msg(
          "Slub Code update ready. It installs by itself once no threads are running and Slub Code is in the background. Click to restart now to update Slub Code.",
        ),
      );
    case "updating":
      return m(msg("Restarting Slub Code to update…"));
    case "failed":
      return m(
        msg("Slub Code update failed. Check the log: {logPath}", { logPath: status.logPath }),
      );
    default:
      return null;
  }
}

export function useSelfUpdate() {
  const environmentId = usePrimaryEnvironmentId();
  const [snapshot, setSnapshot] = useState<{
    environmentId: EnvironmentId;
    status: SelfUpdateStatus | null;
  } | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!environmentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateStatus, {
          environmentId,
          input: {},
        });
        if (!cancelled)
          setSnapshot({ environmentId, status: status._tag === "Success" ? status.value : null });
      } catch {
        if (!cancelled) setSnapshot(null);
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 3000);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [environmentId]);
  const status = snapshot?.environmentId === environmentId ? snapshot.status : null;
  return {
    presentation: selfUpdatePresentation(status),
    tooltip: selfUpdateTooltip(status),
    failed: status?.state === "failed",
    install: async () => {
      if (!environmentId || status?.state !== "waiting" || pending.current) return;
      pending.current = true;
      try {
        if (
          !(await ensureLocalApi().dialogs.confirm(
            m(
              msg(
                "Restart now to update Slub Code? Any running threads will be interrupted. Slub Code will close and reopen to install the update.",
              ),
            ),
            { initialFocus: "cancel" },
          ))
        )
          return;
        const result = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateInstall, {
          environmentId,
          input: {},
        });
        if (result._tag !== "Success" || !result.value) throw new Error("Slub Code restart failed");
        setSnapshot({ environmentId, status: { ...status, state: "updating" } });
      } catch {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not restart Slub Code to update")),
            description: m(msg("Check the Slub Code log: {logPath}", { logPath: status.logPath })),
          }),
        );
      } finally {
        pending.current = false;
      }
    },
  };
}
