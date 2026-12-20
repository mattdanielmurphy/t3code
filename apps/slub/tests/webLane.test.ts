// @effect-diagnostics nodeBuiltinImport:off -- Test fixtures on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterAll, expect, it } from "vite-plus/test";

import manifest from "../overrides.json" with { type: "json" };
import { compatKey, nonWebOverrideFiles, webInterfaceKey } from "../scripts/compatKey.ts";
import type { Override } from "../scripts/overlay.ts";
import { repo, slub } from "../scripts/paths.ts";
import {
  WEB_ALPHA_HOST,
  WEB_LANE_HEADER,
  WEB_STAMP_FILE,
  type WebLaneLink,
  compatibleWebBundle,
  makeDesktopWebLanes,
  makeWebDirResolver,
  shippedWebDir,
} from "../webLane.ts";

const root = NodePath.join(slub, "tmp", `web-lane-test-${process.pid}`);
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const bundle = (dir: string, key: string) => {
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, "index.html"), "<!doctype html>");
  NodeFS.writeFileSync(NodePath.join(dir, WEB_STAMP_FILE), JSON.stringify({ stamp: key, key }));
};

it("serves compatible shipments and rollbacks after startup", () => {
  const bundled = NodePath.join(root, "app/client");
  const home = NodePath.join(root, "home");
  bundle(bundled, "same");
  const resolve = makeWebDirResolver(bundled, home);
  expect(resolve()).toBe(bundled);

  const ship = (id: string, key: string) => {
    const dir = NodePath.join(home, "web", id);
    bundle(dir, key);
    const next = NodePath.join(home, "web/current.next");
    NodeFS.symlinkSync(id, next);
    NodeFS.renameSync(next, shippedWebDir(home));
    return dir;
  };
  const first = ship("1", "same");
  expect(resolve()).toBe(first);
  const second = ship("2", "same");
  expect(resolve()).toBe(second);
  ship("3", "other");
  expect(resolve()).toBe(bundled);
  ship("1", "same");
  expect(resolve()).toBe(first);
});

const shipTo = (home: string, link: WebLaneLink, id: string, key: string) => {
  const dir = NodePath.join(home, "web", id);
  if (!NodeFS.existsSync(dir)) bundle(dir, key);
  const next = NodePath.join(home, `web/${link}.next`);
  NodeFS.symlinkSync(id, next);
  NodeFS.renameSync(next, shippedWebDir(home, link));
  return dir;
};

it("falls back to whatever stable serves while alpha is missing or incompatible", () => {
  const bundled = NodePath.join(root, "lanes-fallback/client");
  const home = NodePath.join(root, "lanes-fallback/home");
  bundle(bundled, "same");
  const lanes = makeDesktopWebLanes(bundled, home);
  const sameAsStable = { [WEB_LANE_HEADER]: "same-as-stable" };

  expect(lanes(WEB_ALPHA_HOST)).toEqual({ directory: bundled, headers: sameAsStable });
  const stable = shipTo(home, "current", "1", "same");
  expect(lanes(WEB_ALPHA_HOST)).toEqual({ directory: stable, headers: sameAsStable });

  shipTo(home, "alpha", "2", "other");
  expect(lanes(WEB_ALPHA_HOST)).toEqual({ directory: stable, headers: sameAsStable });
  const alpha = shipTo(home, "alpha", "3", "same");
  expect(lanes(WEB_ALPHA_HOST)).toEqual({ directory: alpha, headers: {} });

  NodeFS.rmSync(shippedWebDir(home, "alpha"));
  const nextStable = shipTo(home, "current", "4", "same");
  expect(lanes(WEB_ALPHA_HOST)).toEqual({ directory: nextStable, headers: sameAsStable });
});

it("keeps the stable and alpha lanes independent", () => {
  const bundled = NodePath.join(root, "lanes-independent/client");
  const home = NodePath.join(root, "lanes-independent/home");
  bundle(bundled, "same");
  const lanes = makeDesktopWebLanes(bundled, home);

  const alpha = shipTo(home, "alpha", "1", "same");
  expect(lanes("app")?.directory).toBe(bundled);
  expect(lanes(WEB_ALPHA_HOST)?.directory).toBe(alpha);

  const stable = shipTo(home, "current", "2", "same");
  expect(lanes("app")).toEqual({ directory: stable, headers: {} });
  expect(lanes(WEB_ALPHA_HOST)?.directory).toBe(alpha);

  shipTo(home, "current", "3", "other");
  expect(lanes("app")?.directory).toBe(bundled);
  expect(lanes(WEB_ALPHA_HOST)?.directory).toBe(alpha);
});

it("routes only the stable and alpha protocol hosts", () => {
  const bundled = NodePath.join(root, "lanes-hosts/client");
  bundle(bundled, "same");
  const lanes = makeDesktopWebLanes(bundled, NodePath.join(root, "lanes-hosts/home"));
  expect(lanes("app")?.directory).toBe(bundled);
  expect(lanes(WEB_ALPHA_HOST)?.directory).toBe(bundled);
  expect(lanes("evil")).toBeUndefined();
  expect(lanes("")).toBeUndefined();
  expect(lanes("alpha.app")).toBeUndefined();
});

const overrides = manifest.overrides as Override[];
const withReason = (match: (entry: Override) => boolean) =>
  overrides.map((entry) => (match(entry) ? { ...entry, reason: `${entry.reason}!` } : entry));

it("keeps the key for web-only override changes and changes it for the rest", () => {
  const key = compatKey(repo, overrides);
  expect(
    compatKey(
      repo,
      withReason((entry) => entry.upstream.startsWith("apps/web/")),
    ),
  ).toBe(key);
  expect(
    compatKey(
      repo,
      withReason((entry) => entry.upstream.startsWith("apps/server/")),
    ),
  ).not.toBe(key);
});

it("counts Slub files imported into the server, desktop and shared packages", () => {
  const files = nonWebOverrideFiles(repo, overrides);
  expect(files).toContain("apps/slub/webLane.ts");
  expect(files).toContain("apps/slub/slubTheme.ts");
});

it("separates backend implementation changes from the web-facing protocol", () => {
  const key = webInterfaceKey(repo, overrides);
  expect(
    webInterfaceKey(
      repo,
      withReason((entry) => entry.upstream.startsWith("apps/web/")),
    ),
  ).toBe(key);
  expect(
    webInterfaceKey(
      repo,
      withReason((entry) => entry.upstream.startsWith("packages/contracts/")),
    ),
  ).not.toBe(key);
  expect(
    webInterfaceKey(
      repo,
      withReason((entry) => entry.upstream === "apps/desktop/src/preload.ts"),
    ),
  ).not.toBe(key);
  const rootDir = NodePath.join(root, "keys");
  const source = NodePath.join(rootDir, "apps/server/src/provider.ts");
  NodeFS.mkdirSync(NodePath.dirname(source), { recursive: true });
  NodeChildProcess.execFileSync("git", ["init", "-q", rootDir]);
  NodeFS.writeFileSync(source, "server");
  const before = webInterfaceKey(rootDir, []);
  const full = compatKey(rootDir, []);
  NodeFS.writeFileSync(source, "updated server");
  expect(webInterfaceKey(rootDir, [])).toBe(before);
  expect(compatKey(rootDir, [])).not.toBe(full);
});

it("accepts mixed builds only on the targeted backend with matching contracts", () => {
  const base = { stamp: "old", key: "old", interfaceKey: "v1" };
  const update = { stamp: "new", key: "new", interfaceKey: "v1", targetKey: "old" };
  expect(compatibleWebBundle(base, update)).toBe(true);
  expect(compatibleWebBundle({ ...base, key: "later" }, update)).toBe(false);
  expect(compatibleWebBundle({ ...base, interfaceKey: "v2" }, update)).toBe(false);
  expect(compatibleWebBundle({ stamp: "old", key: "old" }, update)).toBe(false);
});
