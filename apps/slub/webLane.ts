// @effect-diagnostics nodeBuiltinImport:off -- Shared by the server, Electron protocol and release tooling.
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

export function makeWebDirResolver(bundled: string, home: string): () => string {
  const own = readWebStamp(bundled);
  if (!own) return () => bundled;
  const shipped = shippedWebDir(home);
  let lastTarget: string | undefined;
  let selected = bundled;
  return () => {
    let target: string;
    try {
      target = NodeFS.readlinkSync(shipped);
    } catch {
      lastTarget = undefined;
      selected = bundled;
      return bundled;
    }
    if (target !== lastTarget) {
      // ship-web publishes immutable directories through an atomic symlink flip.
      const next = NodePath.resolve(NodePath.dirname(shipped), target);
      selected =
        readWebStamp(next)?.key === own.key && NodeFS.existsSync(NodePath.join(next, "index.html"))
          ? next
          : bundled;
      lastTarget = target;
    }
    return selected;
  };
}
