import { useLocation, useNavigate } from "@tanstack/react-router";
import { EnvironmentId, FILL_PREVIEW_VIEWPORT, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExternalLinkIcon, MessageSquareIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { HostedBrowserWebview } from "~/browser/HostedBrowserWebview";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { formatShortcutLabel } from "~/keybindings";

import { CHATGPT_VOICE_TAB } from "./chatGptVoiceConfig";
import {
  DOT_CHAT_ACTION,
  DOT_CHAT_SHORTCUT,
  DOT_CHAT_PATH,
  DOT_CHAT_TAB,
  DOT_CHAT_TITLE,
  DOT_CHAT_URL,
} from "./dotChatConfig";

const localRef = {
  environmentId: EnvironmentId.make(CHATGPT_VOICE_TAB),
  threadId: ThreadId.make(DOT_CHAT_TAB),
};

export function supportsDotThread() {
  return typeof window !== "undefined" && !!window.desktopBridge?.preview;
}

export function DotThreadSidebarItem() {
  const navigate = useNavigate();
  const active = useLocation({ select: (location) => location.pathname === DOT_CHAT_PATH });
  const { isMobile, setOpenMobile } = useSidebar();
  if (!supportsDotThread()) return null;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          isActive={active}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            if (isMobile) setOpenMobile(false);
            if (!active) void navigate({ href: DOT_CHAT_PATH });
          }}
        >
          <span aria-hidden>🦉</span>
          {DOT_CHAT_TITLE}
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function DotThreadButton() {
  const gt = useGT();
  const navigate = useNavigate();
  if (!supportsDotThread()) return null;
  const shortcut = formatShortcutLabel(DOT_CHAT_SHORTCUT);
  const label = gt("Open {name}", { name: DOT_CHAT_TITLE });
  return (
    <SharedTooltipTrigger
      label={gt("Open {name} ({shortcut})", { name: DOT_CHAT_TITLE, shortcut })}
      side="bottom"
      render={
        <Button
          aria-label={label}
          onClick={() => void navigate({ href: DOT_CHAT_PATH })}
          size="icon"
          variant="ghost"
        >
          <MessageSquareIcon />
        </Button>
      }
    />
  );
}

export function DotThreadHost() {
  return supportsDotThread() ? <DesktopDotThread /> : null;
}

function DesktopDotThread() {
  const gt = useGT();
  const navigate = useNavigate();
  const active = useLocation({ select: (location) => location.pathname === DOT_CHAT_PATH });
  const [started, setStarted] = useState(active);
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  if (active && !started) setStarted(true);

  useEffect(() => {
    const bridge = window.desktopBridge;
    const unplugMenu = bridge?.onMenuAction((action) => {
      if (action === DOT_CHAT_ACTION && !active) void navigate({ href: DOT_CHAT_PATH });
    });
    return unplugMenu;
  }, [active, navigate]);

  useEffect(() => {
    return window.desktopBridge?.preview.onStateChange((id, state) => {
      if (id !== DOT_CHAT_TAB) return;
      if (state.navStatus.kind === "Success") setStatus("ready");
      else if (state.navStatus.kind === "LoadFailed") setStatus("failed");
    });
  }, []);

  const retry = () => {
    setStatus("loading");
    setGeneration(generation + 1);
  };
  const browserLabel = gt("Open {name} in browser", { name: DOT_CHAT_TITLE });

  return (
    <>
      {started ? (
        <HostedBrowserWebview
          key={generation}
          threadRef={localRef}
          tabId={DOT_CHAT_TAB}
          runtimeTabId={DOT_CHAT_TAB}
          initialUrl={DOT_CHAT_URL}
          viewport={FILL_PREVIEW_VIEWPORT}
          pictureInPicture={false}
          profileId={CHATGPT_VOICE_TAB}
          zoomFactor={1}
          {...{ localOnly: true }}
        />
      ) : null}
      {active ? (
        <SidebarInset className="min-h-0" aria-label={DOT_CHAT_TITLE}>
          <WorkspacePageHeader electron className="justify-between border-b">
            <h1 className="flex items-center gap-2 text-sm font-medium">
              <span aria-hidden>🦉</span>
              {DOT_CHAT_TITLE}
            </h1>
            <SharedTooltipTrigger
              label={browserLabel}
              render={
                <Button
                  aria-label={browserLabel}
                  className="[-webkit-app-region:no-drag]"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => void window.desktopBridge?.openExternal(DOT_CHAT_URL)}
                >
                  <ExternalLinkIcon />
                </Button>
              }
            />
          </WorkspacePageHeader>
          {status === "ready" ? (
            <BrowserSurfaceSlot tabId={DOT_CHAT_TAB} visible className="min-h-0 flex-1" />
          ) : (
            <div className="flex grow items-center justify-center" role="status">
              {status === "failed" ? (
                <Button type="button" size="sm" variant="outline" onClick={retry}>
                  <RotateCwIcon /> {gt("Reload {name}", { name: DOT_CHAT_TITLE })}
                </Button>
              ) : (
                <Spinner size="md" aria-label={gt("Loading {name}", { name: DOT_CHAT_TITLE })} />
              )}
            </div>
          )}
        </SidebarInset>
      ) : null}
    </>
  );
}
