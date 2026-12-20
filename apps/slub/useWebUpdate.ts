import { useEffect, useSyncExternalStore } from "react";
import { msg } from "gt-react";

import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { WEB_ALPHA_HOST, WEB_LANE_HEADER, WEB_STAMP_FILE, type WebStamp } from "./webLane";

/** How often an open window asks whether a newer web bundle was shipped. */
const CHECK_MS = 60_000;
/** The alpha window is for trying fresh builds, so it checks often and reloads at once. */
const ALPHA_CHECK_MS = 2_000;

/** The alpha window loads the desktop scheme's `alpha` host; nothing in the bundle says so. */
export const isAlphaWindow = () =>
  window.location.host === WEB_ALPHA_HOST && /^t3code(?:-dev)?:$/.test(window.location.protocol);

export type ServedWebStamp = WebStamp & {
  /** The alpha lane has nothing newer, so the alpha window is showing the stable bundle. */
  readonly sameAsStable: boolean;
};

export async function fetchStamp(): Promise<ServedWebStamp | undefined> {
  try {
    const response = await fetch(`/${WEB_STAMP_FILE}`, { cache: "no-store" });
    if (!response.ok) return undefined;
    const value = await response.json();
    if (typeof value?.stamp !== "string") return undefined;
    return { ...value, sameAsStable: response.headers.get(WEB_LANE_HEADER) === "same-as-stable" };
  } catch {
    return undefined;
  }
}

// Baked into this renderer. A request for the stamp can already return a newer
// bundle before the first effect runs, or after a cached window wakes up.
declare const __SLUB_LOADED_WEB__: readonly [string | undefined, string];
const identity = (value: ServedWebStamp) => JSON.stringify([value.commit, value.stamp]);
const listeners = new Set<() => void>();
let available: ServedWebStamp | null = null;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function publish(next: ServedWebStamp | null) {
  available = next;
  for (const listener of listeners) listener();
}
export function useAvailableWebUpdate() {
  return useSyncExternalStore(subscribe, () => available);
}
export const reloadWeb = () => window.location.reload();

/**
 * Picks up a web bundle shipped with `bun run ship-web` without restarting the app, so
 * agents keep running. A window nobody is looking at reloads by itself; a visible one
 * offers Reload. The alpha window always reloads by itself. Drafts survive: the composer
 * flushes them on unload.
 */
export function useWebUpdate() {
  useEffect(() => {
    const alpha = isAlphaWindow();
    let loaded =
      typeof __SLUB_LOADED_WEB__ === "undefined" ? undefined : JSON.stringify(__SLUB_LOADED_WEB__);
    let toast: ReturnType<typeof toastManager.add> | undefined;
    let sequence = 0;
    let disposed = false;

    const clear = () => {
      if (toast !== undefined) toastManager.close(toast);
      toast = undefined;
      if (available) publish(null);
    };
    const check = async () => {
      const request = ++sequence;
      const next = await fetchStamp();
      if (disposed || request !== sequence || !next) return;
      loaded ??= identity(next);
      if (identity(next) === loaded) return clear();
      if (alpha || document.hidden) return reloadWeb();
      if (available && identity(available) === identity(next)) return;
      clear();
      publish(next);
      // The persistent sidebar action already covers a visible footer. Only
      // use a toast in windows where the sidebar is offscreen or collapsed.
      const footer = document
        .querySelector('[data-slot="sidebar-footer"]')
        ?.getBoundingClientRect();
      if (footer && footer.width > 0 && footer.right > 0 && footer.left < window.innerWidth) return;
      toast = toastManager.add({
        title: m(msg("Interface update ready")),
        description: m(msg("Reload this window. Running threads will continue.")),
        timeout: 0,
        actionProps: { children: m(msg("Reload interface")), onClick: reloadWeb },
      });
    };
    const onVisibility = () => {
      if (document.hidden && available) reloadWeb();
      else if (!document.hidden) void check();
    };

    void check();
    const timer = window.setInterval(() => void check(), alpha ? ALPHA_CHECK_MS : CHECK_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      clear();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
