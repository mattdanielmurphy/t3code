import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { requestWorkspaceFocus } from "./lib/workspaceFocus";
import { rightPanelHostRef, useRightPanelStore } from "./rightPanelStore";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { isMacPlatform } from "./lib/utils";
import { hostEnvironmentIdAtom } from "./state/primaryEnvironment";
import { readEnvironmentScope, useEnvironmentScope } from "./state/session";

export function useOpenHtmlInChrome(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const hostEnvironmentId = useAtomValue(hostEnvironmentIdAtom);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const available =
    environmentId !== null &&
    environmentId === hostEnvironmentId &&
    canOperate &&
    typeof window !== "undefined" &&
    isMacPlatform(navigator.platform) &&
    typeof window.desktopBridge?.openHtmlInChrome === "function";

  return {
    openPrimary: async (input: {
      threadRef: ScopedThreadRef;
      workspaceRoot: string | null;
      panelPath: string;
      resolvePath: () => Promise<string> | string;
      source: HTMLElement;
    }) => {
      const { threadRef, workspaceRoot, source } = input;
      const panel = rightPanelHostRef(threadRef);
      const store = useRightPanelStore.getState;
      const revision = store().markUserAction(panel);
      const current = () =>
        source.isConnected &&
        scopedThreadKey(rightPanelHostRef(threadRef)) === scopedThreadKey(panel) &&
        store().getUserActionRevision(panel) === revision;
      let target = input.panelPath;
      try {
        const path = await input.resolvePath();
        if (!current()) return;
        const relative = workspaceRelativeFilePath(path, workspaceRoot);
        target = relative ?? path;
        // Older shells accept a path but cannot enforce the checkout boundary.
        if (
          available &&
          environmentId &&
          workspaceRoot &&
          relative &&
          environmentId === threadRef.environmentId &&
          appAtomRegistry.get(hostEnvironmentIdAtom) === environmentId &&
          readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
          window.desktopBridge?.supportsWorkspaceHtmlInChrome === true &&
          (await window.desktopBridge.openHtmlInChrome?.({ environmentId, path, workspaceRoot }))
        )
          return;
      } catch {
        // A missing file, unavailable Chrome or failed lookup stays in the sandbox.
      }
      if (!current()) return;
      store().openFile(threadRef, target, undefined, "html");
      requestWorkspaceFocus({ area: "panel" });
    },
    canOpen: (path: string) => available && /^(?:\/[^/]|~\/).*\.html?$/i.test(path),
    open: async (resolvePath: () => string | Promise<string>) => {
      if (!available || environmentId === null) return;
      try {
        const path = await resolvePath();
        if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
        if (await window.desktopBridge?.openHtmlInChrome?.({ environmentId, path })) return;
      } catch {
        // A failed lookup or desktop launch gets the same user-facing error.
      }
      toastManager.add({
        type: "error",
        title: gt("Unable to open file in Chrome"),
        description: gt(
          "Check that the file is available on this Mac and Google Chrome is installed.",
        ),
      });
    },
  };
}
