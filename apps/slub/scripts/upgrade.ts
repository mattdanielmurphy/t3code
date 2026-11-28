// @effect-diagnostics nodeBuiltinImport:off -- Audited, explicit git and build operations.
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import { repo, slub } from "./paths.ts";
import type { Override } from "./overlay.ts";

export function newestStable(tags: string[]) {
  return tags
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
    .sort((a, b) => {
      const left = a.slice(1).split(".").map(Number);
      const right = b.slice(1).split(".").map(Number);
      for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return right[i]! - left[i]!;
      return 0;
    })[0];
}

/** Overrides whose upstream file differs from the blob this fork was audited against. */
export function changedOverrides(
  entries: readonly Override[],
  blobAt: (upstream: string) => string,
) {
  return entries.filter((entry) => blobAt(entry.upstream) !== entry.blob);
}

/** Loud files carry the Groq provider; a silent upstream change there would break dictation. */
export function reviewReport(changed: readonly Override[]) {
  if (changed.length === 0) return "All override bases match the stable tag.";
  const loud = changed.filter((entry) => entry.loud);
  const list = (entries: readonly Override[]) =>
    entries.map((entry) => `  ${entry.upstream}: ${entry.reason}`).join("\n");
  const banner = loud.length
    ? [
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!",
        "!!! UPSTREAM CHANGED FILES THAT CARRY THE SLUB GROQ DICTATION PROVIDER !!!",
        "!!! Re-audit these edits by hand; do not accept them blindly.           !!!",
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!",
        list(loud),
        "",
      ].join("\n")
    : "";
  const rest = changed.filter((entry) => !entry.loud);
  return `${banner}Review changed overrides:\n${list(rest.length ? rest : loud)}`;
}

function run(command: string, args: string[], cwd = repo, capture = false) {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
  });
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed; inspect the checkout before continuing`);
  return result.stdout?.trim() ?? "";
}

function main() {
  const apply = process.argv.includes("--apply");
  if (apply && run("git", ["status", "--porcelain"], repo, true))
    throw new Error("Commit or stash local work before upgrading");
  if (apply && run("git", ["branch", "--show-current"], repo, true) !== "slub")
    throw new Error("Switch to slub before applying an upgrade");
  run("git", ["fetch", "upstream", "--tags"]);
  const latest = newestStable(run("git", ["tag", "--list"], repo, true).split("\n"));
  if (!latest) throw new Error("No stable upstream tag found");
  const manifestPath = NodePath.resolve(slub, "overrides.json");
  const manifest: { baseTag: string; overrides: Override[] } = JSON.parse(
    NodeFS.readFileSync(manifestPath, "utf8"),
  );
  console.log(`Pinned: ${manifest.baseTag}; newest stable: ${latest}`);
  if (apply) run("git", ["merge", "--no-edit", latest]);
  const blobAt = (upstream: string) =>
    run("git", ["rev-parse", `${latest}:${upstream}`], repo, true);
  const changed = changedOverrides(manifest.overrides, blobAt);
  console.log(reviewReport(changed));
  const accepted = apply && process.argv.includes("--accept-overrides");
  if (changed.some((entry) => entry.loud) && !accepted) process.exitCode = 1;
  if (!apply) {
    console.log("Apply the weekly upgrade with: bun apps/slub/scripts/upgrade.ts --apply");
    return;
  }
  if (changed.length && !process.argv.includes("--accept-overrides")) {
    console.log(
      "Override bases remain unchanged until you review them; use --accept-overrides after auditing the source diffs.",
    );
    process.exitCode = 1;
  } else {
    for (const entry of manifest.overrides) entry.blob = blobAt(entry.upstream);
    manifest.baseTag = latest;
    NodeFS.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const packagePath = NodePath.resolve(slub, "package.json");
    const pkg = JSON.parse(NodeFS.readFileSync(packagePath, "utf8"));
    pkg.version = latest.slice(1);
    NodeFS.writeFileSync(packagePath, JSON.stringify(pkg, null, 2) + "\n");
  }
  run("vp", ["i"]);
  run("bun", ["scripts/typecheck.ts"], slub);
  run("vp", ["test", "run"], slub);
  run("bun", ["scripts/build.ts"], slub);
  console.log("Inspect and commit the audited upgrade, then push slub to origin.");
}

if (import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1] ?? "")).href) main();
