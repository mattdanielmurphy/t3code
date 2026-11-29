import { useEffect } from "react";
import { msg } from "gt-react";

import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { WEB_STAMP_FILE, type WebStamp } from "./webLane";

/** How often an open window asks whether a newer web bundle was shipped. */
const CHECK_MS = 60_000;

async function fetchStamp(): Promise<WebStamp | undefined> {
  try {
    const response = await fetch(`/${WEB_STAMP_FILE}`, { cache: "no-store" });
    if (!response.ok) return undefined;
    const value = await response.json();
    return typeof value?.stamp === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Picks up a web bundle shipped with `bun run ship-web` without restarting the app, so
 * agents keep running. A window nobody is looking at reloads by itself; a visible one
 * offers Reload. Drafts survive: the composer flushes them on unload.
 */
export function useWebUpdate() {
  useEffect(() => {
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
      if (document.hidden) return reload();
      if (offered) return;
      offered = true;
      toastManager.add({
        title: m(msg("Slub Code updated")),
        description: next.stamp,
        timeout: 0,
        actionProps: { children: m(msg("Reload")), onClick: reload },
      });
    };
    const onVisibility = () => {
      if (document.hidden && offered) reload();
      else if (!document.hidden) void check();
    };

    void check();
    const timer = window.setInterval(() => void check(), CHECK_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
