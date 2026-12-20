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
  /** Client-facing contracts, independent of backend implementation changes. */
  readonly interfaceKey?: string;
  /** A mixed shipment is only for this installed app, never a later installation. */
  readonly targetKey?: string;
  /** Full commit the bundle was built from; older builds only carry the short hash in `stamp`. */
  readonly commit?: string;
  /** Set on bundles `ship-web --alpha` shipped. */
  readonly lane?: "alpha";
};

export function readWebStamp(dir: string): WebStamp | undefined {
  try {
    const value = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, WEB_STAMP_FILE), "utf8"));
    if (typeof value?.stamp === "string" && typeof value?.key === "string") return value;
  } catch {}
  return undefined;
}

/** The links `ship-web` flips: `current` feeds every window, `alpha` only the alpha window. */
export type WebLaneLink = "current" | "alpha";

/** The desktop protocol host the alpha window loads; its own origin keeps its storage apart. */
export const WEB_ALPHA_HOST = "alpha";

/** Set to `same-as-stable` on alpha responses that fall back to the stable lane. */
export const WEB_LANE_HEADER = "x-slub-web-lane";

/** `<home>/web/<link>`, a link `ship-web` flips to the newest bundle. */
export const shippedWebDir = (home: string, link: WebLaneLink = "current") =>
  NodePath.join(home, "web", link);

export function compatibleWebBundle(own: WebStamp, candidate: WebStamp | undefined) {
  if (!candidate || !own.key) return false;
  if (candidate.targetKey === undefined) return candidate.key === own.key;
  return (
    candidate.targetKey === own.key &&
    !!own.interfaceKey &&
    candidate.interfaceKey === own.interfaceKey
  );
}

export function makeWebDirResolver(
  bundled: string,
  home: string,
  link: WebLaneLink = "current",
  fallback: () => string = () => bundled,
): () => string {
  const own = readWebStamp(bundled);
  if (!own) return fallback;
  const shipped = shippedWebDir(home, link);
  let lastTarget: string | undefined;
  let selected: string | undefined;
  return () => {
    let target: string;
    try {
      target = NodeFS.readlinkSync(shipped);
    } catch {
      lastTarget = undefined;
      selected = undefined;
      return fallback();
    }
    if (target !== lastTarget) {
      // ship-web publishes immutable directories through an atomic symlink flip.
      const next = NodePath.resolve(NodePath.dirname(shipped), target);
      selected =
        compatibleWebBundle(own, readWebStamp(next)) &&
        NodeFS.existsSync(NodePath.join(next, "index.html"))
          ? next
          : undefined;
      lastTarget = target;
    }
    return selected ?? fallback();
  };
}

export type DesktopWebLane = {
  readonly directory: string;
  readonly headers: Readonly<Record<string, string>>;
};

/** Which folder each desktop protocol host serves: `app` the stable lane, `alpha` the alpha lane. */
export type DesktopWebLanes = (host: string) => DesktopWebLane | undefined;

export function makeDesktopWebLanes(bundled: string, home: string): DesktopWebLanes {
  const stable = makeWebDirResolver(bundled, home);
  const alpha = makeWebDirResolver(bundled, home, "alpha", stable);
  return (host) => {
    if (host === "app") return { directory: stable(), headers: {} };
    if (host !== WEB_ALPHA_HOST) return undefined;
    const directory = alpha();
    return {
      directory,
      headers: directory === stable() ? { [WEB_LANE_HEADER]: "same-as-stable" } : {},
    };
  };
}
