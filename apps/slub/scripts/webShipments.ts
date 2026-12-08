// @effect-diagnostics nodeBuiltinImport:off -- Local release tooling runs outside an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { type WebLaneLink, readWebStamp } from "../webLane.ts";

/** Shipped bundles kept per lane besides the live ones, for rollback and for windows still on an older one. */
const KEEP = 3;

/** The bundle folders under `<home>/web` and the `current` and `alpha` links that pick one. */
export function webShipments(webRoot: string) {
  const laneOf = (name: string): WebLaneLink =>
    readWebStamp(NodePath.join(webRoot, name))?.lane === "alpha" ? "alpha" : "current";
  /** Bundle folders of one lane, oldest first. Names are build times in ms. */
  const bundles = (link: WebLaneLink) =>
    NodeFS.existsSync(webRoot)
      ? NodeFS.readdirSync(webRoot)
          .filter((name) => /^\d+$/.test(name) && laneOf(name) === link)
          .sort((a, b) => Number(a) - Number(b))
      : [];
  const live = (link: WebLaneLink) => {
    try {
      return NodePath.basename(NodeFS.readlinkSync(NodePath.join(webRoot, link)));
    } catch {
      return undefined;
    }
  };
  /** Atomic: windows never see a half-written link. */
  const flip = (link: WebLaneLink, name: string) => {
    const next = NodePath.join(webRoot, `${link}.next-${process.pid}`);
    NodeFS.symlinkSync(name, next);
    NodeFS.renameSync(next, NodePath.join(webRoot, link));
  };
  /** The bundle the link now points at; alpha with nothing earlier drops its link and shows stable. */
  const rollback = (link: WebLaneLink): string | null | undefined => {
    const all = bundles(link);
    const index = all.indexOf(live(link) ?? "");
    if (index >= 1) {
      flip(link, all[index - 1]!);
      return all[index - 1]!;
    }
    if (link === "alpha" && live(link) !== undefined) {
      NodeFS.unlinkSync(NodePath.join(webRoot, link));
      return null;
    }
    return undefined;
  };
  /** Shipped bundles are generated output; older ones are deleted, not trashed. */
  const prune = () => {
    const linked = new Set([live("current"), live("alpha")]);
    for (const link of ["current", "alpha"] as const) {
      const all = bundles(link);
      for (const old of all.slice(0, Math.max(0, all.length - KEEP))) {
        if (!linked.has(old))
          NodeFS.rmSync(NodePath.join(webRoot, old), { recursive: true, force: true });
      }
    }
  };
  return { bundles, live, flip, rollback, prune };
}
