import { useEffect } from "react";
import { msg } from "gt-react";

import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { WEB_ALPHA_HOST, WEB_LANE_HEADER, WEB_STAMP_FILE, webBuildLabel, type WebStamp } from "./webLane";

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

/**
 * Picks up a web bundle shipped with `bun run ship-web` without restarting the app, so
 * agents keep running. A window nobody is looking at reloads by itself; a visible one
 * offers Reload. The alpha window always reloads by itself. Drafts survive: the composer
 * flushes them on unload.
 */
export function useWebUpdate() {
  useEffect(() => {
    const alpha = isAlphaWindow();
    let loaded: string | undefined;
    let offered = false;
    let disposed = false;

    const reload = () => window.location.reload();
    const check = async () => {
      const next = await fetchStamp();
      if (disposed || !next) return;
      if (loaded === undefined) {
        loaded = next.stamp;
        return;
      }
      if (next.stamp === loaded) return;
      if (alpha || document.hidden) return reload();
      if (offered) return;
      offered = true;
      toastManager.add({
        title: m(msg("Slub Code updated")),
        description: webBuildLabel(next),
        timeout: 0,
        actionProps: { children: m(msg("Reload")), onClick: reload },
      });
    };
    const onVisibility = () => {
      if (document.hidden && offered) reload();
      else if (!document.hidden) void check();
    };

    void check();
    const timer = window.setInterval(() => void check(), alpha ? ALPHA_CHECK_MS : CHECK_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
