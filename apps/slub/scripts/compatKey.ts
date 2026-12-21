// @effect-diagnostics nodeBuiltinImport:off -- Build tooling runs outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Override } from "./overlay.ts";

/** Everything the server and desktop shell are built from. The web client is the only thing left out. */
const ROOTS = [
  "apps/server",
  "apps/desktop",
  "packages",
  "native",
  "scripts/lib",
  "package.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
];
/** Slub files that end up outside the web client. */
const SLUB_ROOTS = [
  // The server imports this through autoEffortClassifierServer.ts, outside the override manifest.
  "apps/slub/autoEffortClassifier.ts",
  "apps/slub/*Contract.ts",
  "apps/slub/subscriptionClassifier.ts",
  "apps/slub/webLane.ts",
  "apps/slub/assets",
  "apps/slub/hudkit/stayInMenuBar.ts",
  "apps/slub/scripts/Presence.swift",
  "apps/slub/scripts/build.ts",
  "apps/slub/scripts/compatKey.ts",
  "apps/slub/scripts/releaseIdentity.ts",
  "apps/slub/package.json",
  "apps/slub/scripts/package.ts",
  "apps/slub/scripts/overlay.ts",
  "apps/slub/scripts/branding.ts",
];
const isTest = (file: string) => /\.(test|slub)\.[cm]?[jt]sx?$/.test(file);

const resolveImport = (repo: string, from: string, specifier: string) => {
  const base = NodePath.resolve(repo, NodePath.dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
    if (NodeFS.existsSync(candidate) && NodeFS.statSync(candidate).isFile())
      return NodePath.relative(repo, candidate);
  }
  throw new Error(`Slub compat key: cannot resolve ${specifier} imported into ${from}`);
};

/** Slub files imported into, or replacing, upstream code outside apps/web. */
export function nonWebOverrideFiles(repo: string, overrides: readonly Override[]): string[] {
  const files = new Set<string>();
  for (const entry of overrides) {
    // The web client and the iPhone app are not part of the server/desktop build.
    if (entry.upstream.startsWith("apps/web/") || entry.upstream.startsWith("apps/mobile/"))
      continue;
    if (entry.replacement) files.add(NodePath.join("apps/slub", entry.replacement));
    for (const edit of entry.edits ?? []) {
      for (const match of edit.after.matchAll(/from "([^"]*slub\/[^"]+)"/g))
        files.add(resolveImport(repo, entry.upstream, match[1]!));
    }
  }
  return [...files];
}

/**
 * Two builds with the same key have the same server, contracts and desktop shell, so a web
 * bundle from one runs safely on the other. Reads the working tree, so uncommitted edits count.
 */
export function compatKey(repo: string, overrides: readonly Override[]): string {
  return hashInputs(repo, overrides, [...ROOTS, ...SLUB_ROOTS]);
}

// Keep both ends of IPC, RPC, auth, static serving and shared code in lockstep.
// Changes behind those interfaces (e.g. a provider adapter) need a new app but
// need not hold its renderer. Add new public surfaces here before using them.
export function webInterfaceKey(repo: string, overrides: readonly Override[]): string {
  const roots = [
    "packages",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "apps/desktop/src/preload.ts",
    "apps/desktop/src/ipc",
    "apps/desktop/src/permissions",
    "apps/server/src/auth",
    "apps/server/src/http.ts",
    "apps/server/src/ws.ts",
    "apps/slub/webLane.ts",
    "apps/slub/bottomBarPresence.ts",
    "apps/slub/*Contract.ts",
  ];
  const boundary = overrides.filter(({ upstream }) =>
    roots.some((root) => upstream === root || upstream.startsWith(root + "/")),
  );
  return hashInputs(repo, boundary, roots);
}

function hashInputs(repo: string, overrides: readonly Override[], roots: string[]): string {
  const listed = NodeChildProcess.execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...roots],
    { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter(Boolean);
  const files = [...new Set([...listed, ...nonWebOverrideFiles(repo, overrides)])]
    .filter((file) => !isTest(file))
    .sort();
  const hash = NodeCrypto.createHash("sha256");
  hash.update(JSON.stringify(overrides.filter((entry) => !entry.upstream.startsWith("apps/web/"))));
  for (const file of files) {
    const path = NodePath.resolve(repo, file);
    if (!NodeFS.existsSync(path)) continue; // Deleted but not yet staged.
    hash.update(`\0${file}\0`);
    hash.update(NodeFS.readFileSync(path));
  }
  return hash.digest("hex").slice(0, 16);
}

/** Assign one HUD Kit label for the app, About, and web client. Keep commit identity separate. */
export function buildStamp(repo: string, now = new Date()): string {
  const kit = process.env.HUD_KIT ?? NodePath.resolve(repo, "../hud-kit");
  const script = NodePath.join(kit, "selfupdate/build_name.py");
  const timestamp = new Date(now.getTime() - 6 * 3600000)
    .toISOString()
    .replace(/\D/g, "")
    .slice(0, 12);
  // Standalone builds outside the owner's workspace have no sibling HUD Kit checkout.
  if (!NodeFS.existsSync(script)) return `Beacon-${timestamp}`;
  return NodeChildProcess.execFileSync("python3", [script, "label", "--timestamp", timestamp], {
    encoding: "utf8",
  }).trim();
}

/** Full hash of HEAD, so the self-updater can tell which commits an installed build contains. */
export function buildCommit(repo: string): string {
  return NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
}
