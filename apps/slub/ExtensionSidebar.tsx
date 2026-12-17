import { useParams } from "@tanstack/react-router";
import { GlobeIcon, LoaderCircleIcon, SettingsIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../web/src/components/ui/button";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import {
  type ComposerThreadTarget,
  composerTargetKey,
  useComposerDraftStore,
} from "../web/src/composerDraftStore";
import { resolveThreadRouteTarget } from "../web/src/threadRoutes";
import { extensionParentOrigin, postToExtension } from "./extensionFrame";
import {
  attachExtensionPage,
  carryOfferedPages,
  extensionPageStore,
  receiveExtensionMessage,
} from "./extensionPage";

/** The composer on screen: the routed thread or draft. */
function useRouteComposerTarget(): ComposerThreadTarget | null {
  const route = resolveThreadRouteTarget(useParams({ strict: false }));
  if (route?.kind === "server") return route.threadRef;
  return route?.kind === "draft" ? route.draftId : null;
}

const useExtensionPage = () =>
  useSyncExternalStore(extensionPageStore.subscribe, extensionPageStore.get, () => null);

/**
 * In the Chrome sidebar, the page being viewed joins the composer by itself: once per page and
 * composer, as a removable SnapShot image. Mounted once for the whole app.
 */
export function ExtensionPageAttach() {
  const target = useRouteComposerTarget();
  const targetKey = target === null ? null : composerTargetKey(target);
  const page = useExtensionPage();
  const pageKey = page === null || page.loading ? null : page.key;
  const previousTarget = useRef<ComposerThreadTarget | null>(null);

  useEffect(() => {
    if (extensionParentOrigin() === null) return;
    window.addEventListener("message", receiveExtensionMessage);
    postToExtension({ type: "page-hello" });
    return () => window.removeEventListener("message", receiveExtensionMessage);
  }, []);

  // A draft promoted to this thread already offered its pages, so its first send is not repeated.
  const carryPromotedDraft = useEffectEvent((_targetKey: string | null) => {
    const before = previousTarget.current;
    previousTarget.current = target;
    if (typeof before !== "string" || target === null || typeof target === "string") return;
    const store = useComposerDraftStore.getState();
    const promoted =
      store.getPromotedDraftRedirect(before) ?? store.getDraftSession(before)?.promotedTo ?? null;
    if (promoted?.environmentId === target.environmentId && promoted.threadId === target.threadId) {
      carryOfferedPages(composerTargetKey(before), composerTargetKey(target));
    }
  });
  const attachNewPage = useEffectEvent((_targetKey: string | null, _pageKey: string | null) => {
    if (target !== null && extensionParentOrigin() !== null) void attachExtensionPage(target);
  });
  // Declared first, so it runs before the attach below on the same change.
  useEffect(() => carryPromotedDraft(targetKey), [targetKey]);
  useEffect(() => attachNewPage(targetKey, pageKey), [targetKey, pageKey]);

  return null;
}

const notify = (title: string, description: string) =>
  toastManager.add(stackedThreadToast({ type: "error", title, description }));

/**
 * Toolbar buttons that exist only inside the Chrome sidebar: attach the page again, and the
 * sidebar's own settings (the panel has no header of its own, to save its height).
 */
export function ExtensionToolbarButtons() {
  const target = useRouteComposerTarget();
  const page = useExtensionPage();
  const [attaching, setAttaching] = useState(false);
  if (extensionParentOrigin() === null) return null;

  const attach = async () => {
    if (target === null || attaching) return;
    setAttaching(true);
    try {
      const result = await attachExtensionPage(target, { force: true });
      if (result === "failed") {
        notify("Could not attach this page", "Chrome did not send a copy of the page. Try again.");
      } else if (result === "full") {
        notify("Too many attachments", "Remove an attachment, then attach the page again.");
      }
    } finally {
      setAttaching(false);
    }
  };

  const attachLabel =
    page === null
      ? "Open a web page in this Chrome window to attach it"
      : target === null
        ? "Open a thread to attach this page"
        : `Attach this page again: ${page.title}`;
  return (
    <>
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={attachLabel}
        side="bottom"
      >
        <Button
          className="shrink-0"
          variant="ghost"
          size="icon-sm"
          aria-label={attachLabel}
          data-slub-attach-page
          disabled={page === null || target === null}
          aria-busy={attaching}
          onClick={() => void attach()}
        >
          {attaching ? (
            <LoaderCircleIcon className="size-4 animate-spin" />
          ) : (
            <GlobeIcon className="size-4" />
          )}
        </Button>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label="Sidebar settings: browser tools, userscripts, dark mode"
        side="bottom"
      >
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
      </SharedTooltipTrigger>
    </>
  );
}
