import { EnvironmentId, FILL_PREVIEW_VIEWPORT, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ExternalLinkIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RotateCwIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { HostedBrowserWebview } from "~/browser/HostedBrowserWebview";
import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useViewportSize } from "~/hooks/useViewportSize";
import { isMacPlatform } from "~/lib/utils";

import { CHATGPT_VOICE_TAB } from "./chatGptVoiceConfig";
import { DOT_CHAT_ACTION, DOT_CHAT_TAB, DOT_CHAT_URL } from "./dotChatConfig";

const preferenceKey = "slub:dot-open";
const localRef = {
  environmentId: EnvironmentId.make(CHATGPT_VOICE_TAB),
  threadId: ThreadId.make(DOT_CHAT_TAB),
};

export function supportsDotPane() {
  return typeof window !== "undefined" && !!window.desktopBridge?.preview;
}

export function showDotPane() {
  window.dispatchEvent(new Event(DOT_CHAT_ACTION));
}

export function DotPaneButton() {
  const gt = useGT();
  if (!supportsDotPane()) return null;
  const shortcut = isMacPlatform(navigator.platform) ? "⌘⇧Y" : "Ctrl+Shift+Y";
  const label = gt("Open Dot ({shortcut})", { shortcut });
  return (
    <SharedTooltipTrigger
      label={label}
      side="bottom"
      render={
        <Button
          aria-controls="slub-dot-pane"
          aria-label={gt("Open Dot")}
          className="pointer-events-auto"
          onClick={showDotPane}
          size="icon"
          variant="ghost"
        >
          <PanelRightOpenIcon />
        </Button>
      }
    />
  );
}

export function DotPane({ appModalPath }: { appModalPath?: string | undefined }) {
  return supportsDotPane() ? <DesktopDotPane appModalPath={appModalPath} /> : null;
}

function DesktopDotPane({ appModalPath }: { appModalPath: string | undefined }) {
  const gt = useGT();
  const [workspaceOpen, setWorkspaceOpen] = useLocalStorage(preferenceKey, false, Schema.Boolean);
  const [started, setStarted] = useState(workspaceOpen);
  const [modalOpen, setModalOpen] = useState(false);
  const [previousModalPath, setPreviousModalPath] = useState(appModalPath);
  if (previousModalPath !== appModalPath) {
    setPreviousModalPath(appModalPath);
    setModalOpen(false);
  }
  const inAppModal = appModalPath !== undefined;
  const open = inAppModal ? modalOpen : workspaceOpen;
  const setOpen = inAppModal ? setModalOpen : setWorkspaceOpen;
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const { width } = useViewportSize();
  const overlay = inAppModal || width < 920;
  const paneRef = useRef<HTMLDivElement>(null);
  const focusFrame = useRef<number | null>(null);
  const openAndFocus = useEffectEvent(() => {
    setStarted(true);
    setOpen(true);
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      const guest = document.querySelector<HTMLElement>(
        `webview[data-preview-tab="${DOT_CHAT_TAB}"]:not([aria-hidden])`,
      );
      (guest ?? paneRef.current)?.focus();
    });
  });

  useEffect(() => {
    const show = () => openAndFocus();
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === DOT_CHAT_ACTION) show();
    });
    const unsubscribePage = window.desktopBridge?.preview.onStateChange((id, state) => {
      if (id !== DOT_CHAT_TAB) return;
      if (state.navStatus.kind === "Success") setStatus("ready");
      else if (state.navStatus.kind === "LoadFailed") setStatus("failed");
    });
    window.addEventListener(DOT_CHAT_ACTION, show);
    return () => {
      window.removeEventListener(DOT_CHAT_ACTION, show);
      unsubscribe?.();
      unsubscribePage?.();
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    };
  }, []);

  const retry = () => {
    setStatus("loading");
    setGeneration(generation + 1);
  };
  const browserLabel = gt("Open Dot in browser");
  const hideLabel = gt("Hide Dot");
  const pane = (
    <div
      id="slub-dot-pane"
      ref={paneRef}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col bg-background outline-none"
    >
      <div className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 border-b px-3">
        <h2 className="mr-auto text-sm font-medium">Dot</h2>
        <SharedTooltipTrigger
          label={browserLabel}
          render={
            <Button
              aria-label={browserLabel}
              size="icon"
              variant="ghost"
              onClick={() => void window.desktopBridge?.openExternal(DOT_CHAT_URL)}
            >
              <ExternalLinkIcon />
            </Button>
          }
        />
        <SharedTooltipTrigger
          label={hideLabel}
          render={
            <Button
              aria-label={hideLabel}
              size="icon"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              <PanelRightCloseIcon />
            </Button>
          }
        />
      </div>
      {status === "ready" ? (
        <BrowserSurfaceSlot tabId={DOT_CHAT_TAB} visible className="min-h-0 flex-1" />
      ) : (
        <div className="flex grow items-center justify-center" role="status">
          {status === "failed" ? (
            <Button type="button" size="sm" variant="outline" onClick={retry}>
              <RotateCwIcon /> {gt("Reload Dot")}
            </Button>
          ) : (
            <Spinner size="md" aria-label={gt("Loading Dot")} />
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      {workspaceOpen || started ? (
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
      {overlay ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetPopup
            side="right"
            data-slub-dot-over-modal={inAppModal ? "" : undefined}
            showCloseButton={false}
            transitionDurationMs={0}
            className="w-[min(100vw,26rem)] max-w-none"
          >
            <SheetTitle className="sr-only">Dot</SheetTitle>
            {open ? pane : null}
          </SheetPopup>
        </Sheet>
      ) : open ? (
        <aside aria-label="Dot" className="w-[min(26rem,35vw)] shrink-0 border-l">
          {pane}
        </aside>
      ) : null}
    </>
  );
}
