import { SettingsIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../web/src/components/ui/button";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { extensionParentOrigin, postToExtension } from "./extensionFrame";
import { receiveExtensionMessage } from "./extensionPage";

/** Keep the page and tool state current for sends from any composer in the sidebar. */
export function ExtensionSidebarBridge() {
  useEffect(() => {
    if (extensionParentOrigin() === null) return;
    window.addEventListener("message", receiveExtensionMessage);
    postToExtension({ type: "page-hello" });
    return () => window.removeEventListener("message", receiveExtensionMessage);
  }, []);
  return null;
}

export function ExtensionToolbarButtons() {
  if (extensionParentOrigin() === null) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          className="shrink-0"
          variant="ghost"
          size="icon-sm"
          aria-label="Sidebar settings"
          data-slub-sidebar-settings
          onClick={() => postToExtension({ type: "open-settings" })}
        >
          <SettingsIcon className="size-4" />
        </Button>
      }
      label="Sidebar settings: browser tools, userscripts, dark mode"
      side="bottom"
    />
  );
}
