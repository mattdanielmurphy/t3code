import { useSyncExternalStore } from "react";

export type HistoryDirection = "back" | "forward";

function subscribeToNavigationHistory(onChange: () => void): () => void {
  window.navigation.addEventListener("currententrychange", onChange);
  return () => window.navigation.removeEventListener("currententrychange", onChange);
}

export function canNavigateHistory(direction: HistoryDirection): boolean {
  return direction === "back" ? window.navigation.canGoBack : window.navigation.canGoForward;
}

// Pressing back repeatedly in a row skips pages already passed during that run, so a history like
// B C B C B C doesn't bounce between the same two pages. Any other navigation starts a new run.
let backRun: { landingKey: string; seen: Set<string> } | null = null;

export function navigateHistory(direction: HistoryDirection) {
  if (direction === "forward") {
    window.history.forward();
    return;
  }
  const nav = window.navigation;
  if (!nav?.currentEntry) {
    window.history.back();
    return;
  }
  // Desktop uses hash history, so the route lives in the hash, not the pathname.
  const path = (entry: NavigationHistoryEntry) => {
    if (!entry.url) return entry.key as string;
    const url = new URL(entry.url);
    return url.pathname + url.hash.split("?")[0];
  };
  const entries = nav.entries();
  const current = nav.currentEntry;
  if (backRun?.landingKey !== current.key) {
    backRun = { landingKey: current.key, seen: new Set([path(current)]) };
  }
  for (let index = current.index - 1; index >= 0; index--) {
    const entry = entries[index]!;
    if (backRun.seen.has(path(entry))) continue;
    backRun.seen.add(path(entry));
    backRun.landingKey = entry.key;
    nav.traverseTo(entry.key).finished?.catch(() => undefined);
    return;
  }
}

/** Only for Electron: the Navigation API is Chromium-only. */
export function useCanNavigateHistory(direction: HistoryDirection): boolean {
  return useSyncExternalStore(subscribeToNavigationHistory, () => canNavigateHistory(direction));
}
