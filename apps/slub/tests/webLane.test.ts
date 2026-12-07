// @effect-diagnostics nodeBuiltinImport:off -- Test fixtures on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterAll, expect, it } from "vite-plus/test";

import manifest from "../overrides.json" with { type: "json" };
import { compatKey, nonWebOverrideFiles } from "../scripts/compatKey.ts";
import type { Override } from "../scripts/overlay.ts";
import { repo, slub } from "../scripts/paths.ts";
import { WEB_STAMP_FILE, makeWebDirResolver, shippedWebDir } from "../webLane.ts";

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
