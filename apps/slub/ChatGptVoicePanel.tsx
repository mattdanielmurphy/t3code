import { EnvironmentId, FILL_PREVIEW_VIEWPORT, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AudioLinesIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { HostedBrowserWebview } from "~/browser/HostedBrowserWebview";
import { Button } from "~/components/ui/button";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { isMacPlatform } from "~/lib/utils";
import { useSlubFullControls } from "~/slubFullControls";

import { CHATGPT_VOICE_ACTION, CHATGPT_VOICE_TAB, CHATGPT_VOICE_URL } from "./chatGptVoiceConfig";

const storageKey = "slub:chatgpt-voice-preload";
const localRef = {
  environmentId: EnvironmentId.make(CHATGPT_VOICE_TAB),
  threadId: ThreadId.make(CHATGPT_VOICE_TAB),
};

export function supportsChatGptVoicePanel() {
  return (
    typeof window !== "undefined" &&
    !!window.desktopBridge?.preview &&
    isMacPlatform(navigator.platform)
  );
}

export function useShowChatGptVoiceButton() {
  const showFullControls = useSlubFullControls();
  return showFullControls && supportsChatGptVoicePanel();
}

export function ChatGptVoiceButton() {
  const gt = useGT();
  const showButton = useShowChatGptVoiceButton();
  if (!showButton) return null;
  const label = gt("Open ChatGPT Voice");
  return (
    <SharedTooltipTrigger
      label={label}
      side="bottom"
      render={
        <Button
          aria-label={label}
          data-slub-chatgpt-voice-button=""
          className="pointer-events-auto [-webkit-app-region:no-drag]"
          onClick={() => window.dispatchEvent(new Event(CHATGPT_VOICE_ACTION))}
          size="icon-sm"
          variant="ghost"
        >
          <AudioLinesIcon />
        </Button>
      }
    />
  );
}

export function ChatGptVoicePanel() {
  return supportsChatGptVoicePanel() ? <VoiceSheet /> : null;
}

function VoiceSheet() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const bridge = window.desktopBridge;
    let idle: number | undefined;
    const show = () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
      try {
        window.localStorage.setItem(storageKey, "1");
      } catch {}
      setMounted(true);
      setOpen(true);
    };
    const unsubscribeMenu = bridge?.onMenuAction((action) => {
      if (action === CHATGPT_VOICE_ACTION) show();
    });
    const unsubscribePage = bridge?.preview.onStateChange((id, state) => {
      if (id !== CHATGPT_VOICE_TAB) return;
      setStatus(
        state.navStatus.kind === "Success"
          ? "ready"
          : state.navStatus.kind === "LoadFailed"
            ? "failed"
            : "loading",
      );
    });
    window.addEventListener(CHATGPT_VOICE_ACTION, show);
    try {
      if (window.localStorage.getItem(storageKey) === "1") {
        idle = window.requestIdleCallback(() => setMounted(true), { timeout: 8000 });
      }
    } catch {}
    return () => {
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.removeEventListener(CHATGPT_VOICE_ACTION, show);
      unsubscribeMenu?.();
      unsubscribePage?.();
    };
  }, []);

  const closePage = () => {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {}
    setOpen(false);
    setMounted(false);
    setStatus("loading");
  };
  const openInBrowser = () => void window.desktopBridge?.openExternal(CHATGPT_VOICE_URL);
  const browserLabel = gt("Open ChatGPT in default browser");
  const closeLabel = gt("Close ChatGPT page and release microphone");

  return (
    <>
      {mounted && (
        <HostedBrowserWebview
          threadRef={localRef}
          tabId={CHATGPT_VOICE_TAB}
          runtimeTabId={CHATGPT_VOICE_TAB}
          initialUrl={CHATGPT_VOICE_URL}
          viewport={FILL_PREVIEW_VIEWPORT}
          pictureInPicture={false}
          profileId={CHATGPT_VOICE_TAB}
          zoomFactor={1}
          {...{ localOnly: true }}
        />
      )}
      <Sheet open={open} onOpenChange={setOpen} disablePointerDismissal>
        <SheetPopup className="w-full max-w-none" transitionDurationMs={0} showCloseButton={false}>
          <SheetHeader className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b px-4 py-2">
            <SheetTitle className="col-start-2">{gt("ChatGPT Voice")}</SheetTitle>
            <div className="flex items-center justify-self-end gap-1">
              <SharedTooltipTrigger
                label={browserLabel}
                render={
                  <Button
                    aria-label={browserLabel}
                    size="icon"
                    variant="ghost"
                    onClick={openInBrowser}
                  >
                    <ExternalLinkIcon />
                  </Button>
                }
              />
              <SharedTooltipTrigger
                label={gt("Hide panel and keep page open")}
                render={
                  <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    {gt("Hide")}
                  </Button>
                }
              />
              <SharedTooltipTrigger
                label={closeLabel}
                render={
                  <Button aria-label={closeLabel} size="icon" variant="ghost" onClick={closePage}>
                    <XIcon />
                  </Button>
                }
              />
            </div>
          </SheetHeader>
          {status === "ready" ? (
            <BrowserSurfaceSlot
              tabId={CHATGPT_VOICE_TAB}
              visible={open}
              className="min-h-0 flex-1"
            />
          ) : (
            <div
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3"
              role="status"
            >
              {status === "loading" ? (
                <Spinner size="md" aria-label={gt("Loading ChatGPT")} />
              ) : (
                <Button variant="outline" onClick={openInBrowser}>
                  <ExternalLinkIcon /> {gt("ChatGPT couldn’t load. Open in browser")}
                </Button>
              )}
            </div>
          )}
        </SheetPopup>
      </Sheet>
    </>
  );
}
