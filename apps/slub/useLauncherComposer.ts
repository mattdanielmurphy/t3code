import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { toastManager } from "../web/src/components/ui/toast";
import { DraftId, useComposerDraftStore } from "../web/src/composerDraftStore";
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { readProjects } from "../web/src/state/entities";
import { resolveThreadRouteTarget } from "../web/src/threadRoutes";
import type { LauncherComposerBridge } from "./launcherComposerContract";

declare global {
  interface Window {
    slubLauncherComposer?: LauncherComposerBridge;
  }
}

const draftStorageKey = "slub:launcher-composer-draft";
const editorSelector = '[data-testid="composer-editor"][contenteditable="true"]';
const editorEscapeEvent = "slub:launcher-editor-escape";

function isBareEscape(event: KeyboardEvent): boolean {
  return (
    event.key === "Escape" &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.repeat &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

// ProseMirror prevents the default action even for Escape keys it did not handle.
export function dispatchLauncherEditorEscape(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || !isBareEscape(event) || !(event.target instanceof Element)) {
    return false;
  }
  if (!event.target.matches(editorSelector)) return false;
  return !event.target.dispatchEvent(
    new Event(editorEscapeEvent, { bubbles: true, cancelable: true }),
  );
}

type LauncherRequest = {
  returnTo: string;
  draftId: DraftId | null;
};

export function useLauncherComposer(enabled: boolean): boolean {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const scratch = useScratchProject();
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draftEnvironmentId = useComposerDraftStore((store) =>
    target?.kind === "draft"
      ? (store.getDraftSession(target.draftId)?.environmentId ?? null)
      : null,
  );
  const currentEnvironmentId =
    target?.kind === "server" ? target.threadRef.environmentId : draftEnvironmentId;
  const scratchEnvironmentId = scratch.scratchEnvironmentId(currentEnvironmentId);
  const openNewThread = useNewThreadHandler();
  const bridge = window.slubLauncherComposer;
  const request = useRef<LauncherRequest | null>(null);
  const [draftId, setDraftId] = useState<DraftId | null>(null);

  const dismiss = useEffectEvent(() => {
    const current = request.current;
    if (!current) {
      bridge?.report("dismissed");
      return;
    }
    request.current = null;
    setDraftId(null);
    bridge?.report("dismissed");
    if (current.draftId && router.state.location.pathname === `/draft/${current.draftId}`) {
      void router.navigate({ href: current.returnTo, replace: true });
    }
  });

  const open = useEffectEvent(async () => {
    if (request.current) return;
    const current: LauncherRequest = { returnTo: router.state.location.href, draftId: null };
    request.current = current;
    try {
      const stored = window.localStorage.getItem(draftStorageKey);
      const storedId = stored ? DraftId.make(stored) : null;
      const existing = storedId ? useComposerDraftStore.getState().getDraftSession(storedId) : null;
      let openedId: DraftId;
      if (storedId && existing && !existing.promotedTo) {
        openedId = storedId;
      } else {
        const environmentId = scratchEnvironmentId;
        if (environmentId === null)
          throw new Error("No connected machine offers a projectless draft.");
        const root = scratch.scratchWorkspaceRootFor(environmentId);
        const existingScratch = readProjects().find(
          (project) => project.environmentId === environmentId && isScratchProject(project, root),
        );
        const project = existingScratch ?? (await scratch.openScratchProject(environmentId));
        if (request.current !== current) return;
        if (!project) throw new Error("The projectless draft could not be opened.");
        const opened = await openNewThread(scopeProjectRef(project.environmentId, project.id));
        if (request.current !== current) {
          if (opened && router.state.location.pathname === `/draft/${opened.draftId}`) {
            void router.navigate({ href: current.returnTo, replace: true });
          }
          return;
        }
        if (!opened) throw new Error("The draft could not be opened.");
        openedId = opened.draftId;
        window.localStorage.setItem(draftStorageKey, opened.draftId);
      }
      current.draftId = openedId;
      if (router.state.location.pathname !== `/draft/${openedId}`) {
        await router.navigate({
          to: "/draft/$draftId",
          params: { draftId: openedId },
        });
      }
      if (request.current === current) setDraftId(current.draftId);
    } catch (error) {
      if (request.current !== current) return;
      request.current = null;
      bridge?.report("unavailable");
      toastManager.add({
        type: "error",
        title: "Couldn’t open the launcher composer",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  });

  useEffect(() => {
    if (!enabled || !bridge) return;
    return bridge.onRequest((action) => {
      if (action === "open") void open();
      else dismiss();
    });
  }, [bridge, enabled]);

  useEffect(() => {
    if (enabled && scratchEnvironmentId !== null) bridge?.report("listening");
  }, [bridge, enabled, scratchEnvironmentId]);

  const finish = useEffectEvent(() => {
    request.current = null;
    setDraftId(null);
    bridge?.report("finished");
  });
  useEffect(() => {
    if (!bridge) return;
    return router.subscribe("onResolved", ({ toLocation }) => {
      const current = request.current;
      // Promotion or intentional navigation leaves the compact view. Keep the resulting route.
      if (current?.draftId && toLocation.pathname !== `/draft/${current.draftId}`) finish();
    });
  }, [bridge, router]);

  const active = draftId !== null && pathname === `/draft/${draftId}`;
  useEffect(() => {
    if (!active || !bridge) return;
    const observer = new MutationObserver(focusEditor);
    function focusEditor() {
      const editor = document.querySelector<HTMLElement>(editorSelector);
      if (!editor) return;
      editor.focus({ preventScroll: true });
      if (document.activeElement === editor) {
        observer.disconnect();
        bridge?.report("ready");
      }
    }
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["contenteditable"],
    });
    focusEditor();

    const onEscape = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && isBareEscape(event)) dismiss();
    };
    const onEditorEscape = (event: Event) => {
      event.preventDefault();
      dismiss();
    };
    // The composer and its menus have first use of Escape.
    window.addEventListener("keydown", onEscape);
    window.addEventListener(editorEscapeEvent, onEditorEscape);
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener(editorEscapeEvent, onEditorEscape);
    };
  }, [active, bridge]);

  return active;
}
