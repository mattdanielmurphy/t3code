// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import manifest from "../overrides.json" with { type: "json" };
import { applyEdits, type Override } from "./overlay.ts";
import { repo } from "./paths.ts";

/**
 * Upstream files whose exact source edits no longer apply. The build fails on these
 * ("Slub override needs review"), and the self-updater with it, so a direct fork edit that
 * touches an edit's `before` text must be caught before it is committed (2026-12-18).
 */
export function brokenOverlayEdits(root = repo): string[] {
  const broken: string[] = [];
  for (const entry of manifest.overrides as Override[]) {
    if (!entry.edits?.length) continue;
    const path = NodePath.resolve(root, entry.upstream);
    if (!NodeFS.existsSync(path)) continue;
    try {
      applyEdits(NodeFS.readFileSync(path, "utf8"), entry);
    } catch {
      broken.push(entry.upstream);
    }
  }
  return broken;
}

if (import.meta.main) {
  const broken = brokenOverlayEdits();
  for (const path of broken) {
    console.error(
      `Slub overlay edit no longer applies: ${path}. Keep each edit's "before" text intact in that file, or update apps/slub/overrides.json.`,
    );
  }
  process.exit(broken.length === 0 ? 0 : 1);
}
