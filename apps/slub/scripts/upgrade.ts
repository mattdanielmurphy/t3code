// @effect-diagnostics nodeBuiltinImport:off -- Audited, explicit git and build operations.
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import { repo, slub } from "./paths.ts";
import { applyEdits, type Override } from "./overlay.ts";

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
  blobAt: (upstream: string) => string | null,
) {
  return entries.filter((entry) => blobAt(entry.upstream) !== entry.blob);
}

/** Dictation, mobile and relay overrides require an explicit source review. */
export function reviewReport(changed: readonly Override[]) {
  if (changed.length === 0) return "All override bases match the stable tag.";
  const loud = changed.filter((entry) => entry.loud);
  const list = (entries: readonly Override[]) =>
    entries.map((entry) => `  ${entry.upstream}: ${entry.reason}`).join("\n");
  const banner = loud.length
    ? [
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!",
        "!!! MANUAL REVIEW: GROQ DICTATION PROVIDER, MOBILE AND RELAY OVERRIDES !!!",
        "!!! Re-audit these edits by hand; do not accept them blindly.           !!!",
        "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!",
        list(loud),
        "",
      ].join("\n")
    : "";
  const rest = changed.filter((entry) => !entry.loud);
  return `${banner}Review changed overrides:\n${list(rest)}`;
}

function git(...args: string[]) {
  return NodeChildProcess.execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
}

export function stableTags(advertised: string) {
  const tags = new Map<string, string>();
  for (const line of advertised.split("\n")) {
    const match = /^([0-9a-f]{40})\s+refs\/tags\/(v\d+\.\d+\.\d+)$/.exec(line);
    if (match) tags.set(match[2]!, match[1]!);
  }
  return tags;
}

/** Never resolve a release through the fork's local tag namespace. */
export function resolveStable(pin: string, requested?: string, read = git) {
  const url = read("remote", "get-url", "upstream");
  if (
    !/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)pingdotgg\/t3code(?:\.git)?$/i.test(
      url,
    )
  )
    throw new Error("Expected upstream to be pingdotgg/t3code on GitHub");
  const tags = stableTags(read("ls-remote", "--tags", "--refs", "upstream", "v*"));
  const target = requested ?? newestStable([...tags.keys()]);
  if (!target || !tags.has(pin) || !tags.has(target) || newestStable([pin, target]) !== target)
    throw new Error("Expected a stable upstream pin and a stable release at or after it");
  const ref = (tag: string) => `refs/slub/upstream/${tag}`;
  const selected = [...new Set([pin, target])];
  read(
    "fetch",
    "--no-tags",
    "--no-write-fetch-head",
    "--refmap=",
    "upstream",
    ...selected.map((tag) => `refs/tags/${tag}:${ref(tag)}`),
  );
  for (const tag of selected) {
    if (read("rev-parse", ref(tag)) !== tags.get(tag))
      throw new Error(`Upstream moved ${tag} during the check`);
  }
  const from = read("rev-parse", ref(pin) + "^{commit}");
  const to = read("rev-parse", ref(target) + "^{commit}");
  const head = read("rev-parse", "HEAD");
  if (read("merge-base", from, head) !== from || read("merge-base", from, to) !== from)
    throw new Error("The pinned upstream commit must be an ancestor of both HEAD and the release");
  if (pin !== target && read("merge-base", to, head) === to)
    throw new Error(
      "The release is already in HEAD but the pin is stale. Inspect the previous merge.",
    );
  return { pin, target, from, to, head, tags };
}

export function mergePreview(to: string) {
  const result = NodeChildProcess.spawnSync(
    "git",
    ["-c", "merge.renameLimit=5000", "merge-tree", "--write-tree", "--name-only", "HEAD", to],
    { cwd: repo, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0 && result.status !== 1)
    throw new Error(result.stderr || "Merge preview failed");
  const [tree, ...conflicts] = result.stdout.split("\n\n")[0]!.trim().split("\n");
  if (!tree || !/^[a-f0-9]{40}$/.test(tree)) throw new Error("Invalid git merge preview");
  return { tree, conflicts };
}

export function blobs(rev: string) {
  return new Map(
    git("ls-tree", "-r", rev)
      .split("\n")
      .map((line) => {
        const [metadata, path] = line.split("\t");
        return [path!, metadata!.split(" ")[2]!] as const;
      }),
  );
}

export function checkCandidate(args: string[], to: string, head: string, read = git) {
  const accept = args[0] === "--accept-overrides";
  if (args.length !== 2 || (!accept && args[0] !== "--apply") || args[1] !== to)
    throw new Error(
      "Specify --apply or --accept-overrides followed by the full reviewed release commit",
    );
  if (
    !read("branch", "--show-current").startsWith("upgrade/") ||
    read("rev-parse", "--git-dir") === read("rev-parse", "--git-common-dir")
  )
    throw new Error("Use a linked upgrade/ worktree, never the live branch");
  const report = NodePath.resolve(repo, read("rev-parse", "--git-path", "slub-upgrade.md"));
  if (
    !NodeFS.existsSync(report) ||
    !NodeFS.readFileSync(report, "utf8").includes(auditIdentity(head, to))
  )
    throw new Error(
      "Run and review the overlap audit in this worktree for this HEAD and target first",
    );
  if (!accept && (read("status", "--porcelain") || head !== read("rev-parse", "origin/slub")))
    throw new Error("Start in a clean candidate at origin/slub");
  if (
    accept &&
    (read("rev-parse", "MERGE_HEAD") !== to ||
      read("ls-files", "-u") ||
      read("diff", "--name-only"))
  )
    throw new Error("Resolve and stage all candidate changes before accepting overrides");
  return accept;
}

/** Check the actual merge as often as needed, without accepting any file or changing the pin. */
export function blockedOverrides(
  entries: readonly Override[],
  source: (path: string) => string,
  hasReplacement: (path: string) => boolean,
) {
  return entries.filter((entry) => {
    try {
      const input = source(entry.upstream);
      applyEdits(input, entry);
      return entry.replacement !== undefined && !hasReplacement(entry.replacement);
    } catch {
      return true;
    }
  });
}

function checkMerge(entries: readonly Override[]) {
  if (!git("branch", "--show-current").startsWith("upgrade/"))
    throw new Error("Run --check-merge in the existing upgrade/ candidate");
  const target = git("rev-parse", "--verify", "MERGE_HEAD");
  const conflicts = git("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
  const blocked = blockedOverrides(
    entries,
    (path) => NodeFS.readFileSync(NodePath.resolve(repo, path), "utf8"),
    (path) => NodeFS.existsSync(NodePath.resolve(slub, path)),
  );
  console.log(`Pending merge ${target}. ${conflicts.length} unresolved Git paths.`);
  for (const path of conflicts) console.log(`  Git: ${path}`);
  console.log(`${blocked.length} of ${entries.length} overrides missing a file or an exact match.`);
  for (const entry of blocked) console.log(`  Override: ${entry.upstream}`);
  console.log(
    "No hashes accepted. Source review, typecheck, tests, build and smoke are still required.",
  );
  if (conflicts.length || blocked.length) process.exitCode = 2;
}

/** A local pin alone cannot certify a successful weekly run. */
export function verifyOriginPin(pin: string, release: string, read = git) {
  const remote = read("ls-remote", "--exit-code", "--heads", "origin", "refs/heads/slub").split(
    /\s+/,
  )[0];
  if (!remote || read("rev-parse", "origin/slub") !== remote)
    throw new Error("Fetch origin/slub and recheck the latest remote branch");
  const manifest = JSON.parse(read("show", remote + ":apps/slub/overrides.json")) as {
    baseTag: string;
  };
  if (manifest.baseTag !== pin || read("merge-base", release, remote) !== release)
    throw new Error("The origin/slub pin and ancestry do not confirm the local upgrade");
}

export function reviewedManifest(
  manifest: { baseTag: string; overrides: Override[] },
  target: string,
  read: (path: string) => { source: string; blob: string },
) {
  const overrides = manifest.overrides.map((entry) => {
    const { source, blob } = read(entry.upstream);
    applyEdits(source, entry);
    if (entry.replacement) NodeFS.accessSync(NodePath.resolve(slub, entry.replacement));
    return { ...entry, blob };
  });
  return { ...manifest, baseTag: target, overrides };
}

function verifyCandidate() {
  NodeChildProcess.execFileSync("vp", ["i"], { cwd: repo, stdio: "inherit" });
  for (const task of ["features", "typecheck", "test", "build", "smoke"]) {
    // The updater tests build real worktrees and launch subprocesses under background QoS.
    const options = task === "test" ? ["--testTimeout=60000"] : [];
    NodeChildProcess.execFileSync("bun", ["run", task, ...options], {
      cwd: slub,
      stdio: "inherit",
    });
  }
}

function main() {
  const args = process.argv.slice(2);
  const manifestPath = NodePath.resolve(slub, "overrides.json");
  const manifest: { baseTag: string; overrides: Override[] } = JSON.parse(
    NodeFS.readFileSync(manifestPath, "utf8"),
  );
  if (args.length === 1 && args[0] === "--check-merge") return checkMerge(manifest.overrides);
  // A failed verification can leave a new pin in the candidate. Only the
  // committed pin determines whether the next weekly run is up to date.
  const committed = JSON.parse(git("show", "HEAD:apps/slub/overrides.json")) as { baseTag: string };
  const { pin, target, to, head } = resolveStable(committed.baseTag);
  console.log(`Pinned: ${pin}; newest stable: ${target} (${to})`);
  if (manifest.baseTag !== pin)
    throw new Error(
      "Uncommitted candidate pin. Finish its verification before starting another upgrade.",
    );
  if (pin === target) {
    verifyOriginPin(pin, to);
    console.log("Current. Verified the upstream pin and ancestry in HEAD and origin/slub.");
    return;
  }
  const { tree, conflicts } = mergePreview(to);
  const merged = blobs(tree);
  const changed = changedOverrides(manifest.overrides, (path) => merged.get(path) ?? null);
  console.log(reviewReport(changed));
  console.log(`${conflicts.length} Git conflicts, ${changed.length} override bases to review`);
  const report = NodePath.resolve(repo, git("rev-parse", "--git-path", "slub-upgrade.md"));
  if (args.length === 0) {
    const audit = NodeChildProcess.spawnSync(
      "bun",
      ["apps/slub/scripts/audit.ts", "--target", target, "--no-ai", "--out", report],
      { cwd: repo, stdio: "inherit" },
    );
    if (audit.status !== 0 && audit.status !== 2) throw new Error("Overlap audit failed");
    console.log(`Review ${report} and duplicate features before starting the candidate merge.`);
    if (changed.length || conflicts.length || audit.status === 2) process.exitCode = 2;
    return;
  }
  const accept = checkCandidate(args, to, head);
  if (!accept) {
    const release = JSON.parse(
      NodeChildProcess.execFileSync(
        "gh",
        [
          "release",
          "view",
          target,
          "--repo",
          "pingdotgg/t3code",
          "--json",
          "tagName,isDraft,isPrerelease",
        ],
        { cwd: repo, encoding: "utf8" },
      ),
    );
    if (release.tagName !== target || release.isDraft !== false || release.isPrerelease !== false)
      throw new Error("A published stable upstream release is required");
    const result = NodeChildProcess.spawnSync(
      "git",
      ["-c", "merge.renameLimit=5000", "merge", "--no-ff", "--no-commit", to],
      { cwd: repo, stdio: "inherit" },
    );
    if (result.status !== 0)
      throw new Error(
        "Candidate merge stopped. Inspect git status and resolve conflicts before accepting overrides.",
      );
    console.log("Merge staged only. Review all changes before accepting overrides.");
    return;
  }
  const staged = blobs(git("write-tree"));
  const reviewed = reviewedManifest(manifest, target, (path) => {
    const blob = staged.get(path);
    if (!blob) throw new Error(`Missing override source: ${path}`);
    return { source: NodeFS.readFileSync(NodePath.join(repo, path), "utf8"), blob };
  });
  NodeFS.writeFileSync(manifestPath, JSON.stringify(reviewed, null, 2) + "\n");
  verifyCandidate();
  console.log(
    "Candidate checks passed. Review the staged merge and verify affected features before integrating.",
  );
}

export function auditIdentity(head: string, to: string) {
  return `Merge preview for candidate \`${head}\` against upstream \`${to}\`.`;
}

if (import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1] ?? "")).href) main();
