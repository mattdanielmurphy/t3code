// @effect-diagnostics nodeBuiltinImport:off -- Isolated heartbeat fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import {
  bottomBarAcceptsContext,
  bottomBarPresent,
  parseBottomBarContext,
} from "../bottomBarPresence";

it("falls back for missing, expired, future and non-Mac heartbeats", async () => {
  const root = NodePath.join(import.meta.dirname, "../tmp");
  await NodeFSP.mkdir(root, { recursive: true });
  const dir = await NodeFSP.mkdtemp(NodePath.join(root, "bar-presence-"));
  try {
    const file = NodePath.join(dir, "heartbeat");
    const now = 1_800_000_000_000;
    expect(await bottomBarPresent("darwin", file, now)).toBe(false);
    await NodeFSP.writeFile(file, "");
    await NodeFSP.utimes(file, new Date(now - 1_000), new Date(now - 1_000));
    expect(await bottomBarPresent("darwin", file, now)).toBe(true);
    expect(await bottomBarPresent("linux", file, now)).toBe(false);
    expect(await bottomBarPresent("darwin", file, now + 12_000)).toBe(false);
    expect(await bottomBarPresent("darwin", file, now - 2_000)).toBe(false);
  } finally {
    await NodeFSP.rename(dir, NodePath.join(NodeOS.homedir(), ".Trash", dir.split("/").at(-1)!));
  }
});

it("requires a fresh lease from a context-capable bar", async () => {
  const root = NodePath.join(import.meta.dirname, "../tmp");
  await NodeFSP.mkdir(root, { recursive: true });
  const dir = await NodeFSP.mkdtemp(NodePath.join(root, "bar-context-"));
  try {
    const file = NodePath.join(dir, "heartbeat");
    const now = 1_800_000_000_000;
    const fresh = new Date(now - 1_000);
    await NodeFSP.writeFile(file, "1800000000");
    await NodeFSP.utimes(file, fresh, fresh);
    expect(await bottomBarAcceptsContext("darwin", file, now)).toBe(false);
    await NodeFSP.writeFile(file, "1800000000\ncontext\n");
    await NodeFSP.utimes(file, fresh, fresh);
    expect(await bottomBarAcceptsContext("darwin", file, now)).toBe(true);
    expect(await bottomBarAcceptsContext("darwin", file, now + 12_000)).toBe(false);
  } finally {
    await NodeFSP.rename(dir, NodePath.join(NodeOS.homedir(), ".Trash", NodePath.basename(dir)));
  }
});

it("writes only bounded numeric usage and compaction percentages", () => {
  expect(parseBottomBarContext({ used: 36.6, expected: 90, title: "a private title" })).toEqual({
    used: 37,
    expected: 90,
  });
  expect(parseBottomBarContext({ used: -1, expected: 120 })).toEqual({ used: 0, expected: 100 });
  expect(parseBottomBarContext({ used: 40, expected: Infinity })).toEqual({ used: 40 });
  expect(parseBottomBarContext({ used: "37" })).toBeNull();
  expect(parseBottomBarContext(null)).toBeNull();
});
