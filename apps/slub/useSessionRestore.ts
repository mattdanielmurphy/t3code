import { useLayoutEffect } from "react";
import { hydrateTimelinePositions, serializeTimelinePositions } from "./timelinePersistence";
import { readSessionSnapshot, routeToRestore, SESSION_SNAPSHOT_KEY } from "./sessionSnapshot";
import { extensionParentOrigin } from "./extensionFrame";

const captures = new Set<() => void>();
export function useTimelineSessionCapture(capture: () => void) {
  useLayoutEffect(() => {
    captures.add(capture);
    return () => {
      captures.delete(capture);
    };
  }, [capture]);
}

// Hydrate before the first timeline render; its existing restore hook owns anchoring.
const initialSnapshot = (() => {
  if (extensionParentOrigin() !== null) return null;
  try {
    const snapshot = readSessionSnapshot(window.localStorage);
    if (snapshot) hydrateTimelinePositions(snapshot.timeline);
    return snapshot;
  } catch {
    return null;
  }
})();
type AppHistory = { location: { href: string }; replace: (href: string) => void };
// Desktop uses hash history, so window.location can't be saved as the route.
let appHistory: AppHistory | undefined;
export function restoreSessionRoute(history: AppHistory) {
  if (extensionParentOrigin() !== null) return;
  if (appHistory) return;
  appHistory = history;
  const target = routeToRestore(history.location.href, initialSnapshot);
  if (target) history.replace(target);
}
const sidebarViewport = () =>
  document
    .querySelector<HTMLElement>('[data-slot="sidebar-content"]')
    ?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null;

export function useSessionRestore() {
  useLayoutEffect(() => {
    if (extensionParentOrigin() !== null) return;
    let observer: MutationObserver | undefined;
    let resize: ResizeObserver | undefined;
    let frame = 0;
    let pendingSidebar = initialSnapshot?.sidebarScrollTop ?? null;
    const stopRestore = () => {
      pendingSidebar = null;
      observer?.disconnect();
      resize?.disconnect();
      cancelAnimationFrame(frame);
    };
    const restoreSidebar = () => {
      if (pendingSidebar === null) return;
      const viewport = sidebarViewport();
      if (!viewport) return;
      viewport.scrollTop = pendingSidebar;
      if (Math.abs(viewport.scrollTop - pendingSidebar) < 1) stopRestore();
    };
    // Sidebar rows arrive after environment hydration and reveal the active row on mount.
    if (pendingSidebar !== null) {
      observer = new MutationObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(restoreSidebar);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      resize = new ResizeObserver(restoreSidebar);
      const content = document.querySelector('[data-slot="sidebar-content"]');
      if (content) resize.observe(content);
      frame = requestAnimationFrame(restoreSidebar);
    }
    const onUserInput = (event: Event) => {
      if (sidebarViewport()?.contains(event.target as Node)) stopRestore();
    };
    const save = () => {
      try {
        for (const capture of captures) capture();
        window.localStorage.setItem(
          SESSION_SNAPSHOT_KEY,
          JSON.stringify({
            route: appHistory?.location.href ?? window.location.pathname + window.location.search,
            timeline: serializeTimelinePositions(),
            sidebarScrollTop: pendingSidebar ?? sidebarViewport()?.scrollTop ?? 0,
            savedAt: Date.now(),
          }),
        );
      } catch {
        /* Storage may be unavailable or full. */
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("pagehide", save);
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("wheel", onUserInput, { passive: true });
    document.addEventListener("pointerdown", onUserInput, { passive: true });
    return () => {
      stopRestore();
      window.removeEventListener("pagehide", save);
      window.removeEventListener("beforeunload", save);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("wheel", onUserInput);
      document.removeEventListener("pointerdown", onUserInput);
    };
  }, []);
}
