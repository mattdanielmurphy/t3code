// @effect-diagnostics nodeBuiltinImport:off -- Runs at startup in the desktop main process and the server, before any Effect layer.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** Written beside each web build's index.html. */
export const WEB_STAMP_FILE = "slub-web.json";

export type WebStamp = {
  /** When and from what the bundle was built, e.g. "Nov 29 14:02 · abc1234". */
  readonly stamp: string;
  /** Hash of everything outside the web client; a bundle only runs on an app with the same key. */
  readonly key: string;
  /** Full commit the bundle was built from; older builds only carry the short hash in `stamp`. */
  readonly commit?: string;
};

export function readWebStamp(dir: string): WebStamp | undefined {
  try {
    const value = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, WEB_STAMP_FILE), "utf8"));
    if (typeof value?.stamp === "string" && typeof value?.key === "string") return value;
  } catch {}
  return undefined;
}

/** `<home>/web/current`, a link `ship-web` flips to the newest bundle. */
export const shippedWebDir = (home: string) => NodePath.join(home, "web", "current");

/**
 * The shipped web folder when it was built for this exact app, else the app's own copy.
 * Returns the link itself, not its target, so files are read through it on every request
 * and a later flip reaches open windows without a restart.
 */
export function selectWebDir(bundled: string, home: string | undefined): string {
  if (!home) return bundled;
  const shipped = shippedWebDir(home);
  const own = readWebStamp(bundled);
  const next = readWebStamp(shipped);
  return own &&
    next &&
    own.key === next.key &&
    NodeFS.existsSync(NodePath.join(shipped, "index.html"))
    ? shipped
    : bundled;
}
