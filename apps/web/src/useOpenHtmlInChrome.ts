import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { toastManager } from "./components/ui/toast";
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
