export const SESSION_SNAPSHOT_KEY = "slub.session.v1";
export const SESSION_MAX_AGE = 24 * 60 * 60 * 1000;
export interface SessionSnapshot {
  readonly route: string;
  readonly timeline: string;
  readonly sidebarScrollTop: number;
  readonly savedAt: number;
}

export function readSessionSnapshot(
  storage: Pick<Storage, "getItem">,
  now = Date.now(),
): SessionSnapshot | null {
  try {
    const value = JSON.parse(storage.getItem(SESSION_SNAPSHOT_KEY) ?? "null");
    if (
      !value ||
      typeof value.route !== "string" ||
      !isLocalRoute(value.route) ||
      typeof value.timeline !== "string" ||
      !Number.isFinite(value.sidebarScrollTop) ||
      value.sidebarScrollTop < 0 ||
      !Number.isFinite(value.savedAt) ||
      now - value.savedAt < 0 ||
      now - value.savedAt >= SESSION_MAX_AGE
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

function isLocalRoute(route: string) {
  return route.startsWith("/") && !route.startsWith("//") && !/[\\\r\n]/.test(route);
}

export function routeToRestore(currentRoute: string, snapshot: SessionSnapshot | null) {
  return currentRoute === "/" && snapshot && isLocalRoute(snapshot.route) ? snapshot.route : null;
}
