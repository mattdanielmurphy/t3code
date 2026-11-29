// @effect-diagnostics nodeBuiltinImport:off -- Tests build a throwaway git checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { DEFAULT_SERVER_SETTINGS, DEFAULT_SNOOZE_PRESETS } from "@t3tools/contracts/settings";
import slubDefaults from "../defaults.json" with { type: "json" };
import {
  promoteDefault,
  readSlubDefaultsInfo,
  resolveOwnerRepo,
  validateDefault,
} from "../defaultsServer";

const run = (cwd: string, ...args: Array<string>) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function makeOwner() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slub-owner-"));
  const home = NodePath.join(root, "home");
  const repo = NodePath.join(root, "repo");
  NodeFS.mkdirSync(NodePath.join(home, ".slub"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(repo, "apps/slub"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(repo, "apps/slub/defaults.json"), "{}\n");
  NodeFS.writeFileSync(NodePath.join(repo, "other.txt"), "x");
  run(repo, "init", "-q");
  run(repo, "config", "user.email", "t@example.com");
  run(repo, "config", "user.name", "t");
  run(repo, "add", "-A");
  run(repo, "commit", "-qm", "init");
  NodeFS.writeFileSync(NodePath.join(home, ".slub/owner.json"), JSON.stringify({ repo }));
  return { root, home, repo };
}

it("applies defaults.json to the compiled defaults", () => {
  expect(DEFAULT_SERVER_SETTINGS.snoozePresets).toEqual(slubDefaults.snoozePresets);
  expect(DEFAULT_SNOOZE_PRESETS).toEqual(slubDefaults.snoozePresets);
});

it("is the owner only when owner.json names a checkout that holds defaults.json", () => {
  const { root, home, repo } = makeOwner();
  try {
    expect(resolveOwnerRepo(home)).toBe(repo);
    expect(readSlubDefaultsInfo(home)).toEqual({ owner: true, defaults: {} });
    const other = NodePath.join(root, "other-home");
    expect(resolveOwnerRepo(other)).toBeUndefined();
    expect(readSlubDefaultsInfo(other)).toEqual({ owner: false, defaults: {} });
    NodeFS.mkdirSync(NodePath.join(other, ".slub"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(other, ".slub/owner.json"), JSON.stringify({ repo: root }));
    expect(resolveOwnerRepo(other)).toBeUndefined();
    NodeFS.writeFileSync(
      NodePath.join(other, ".slub/owner.json"),
      JSON.stringify({ repo: "relative" }),
    );
    expect(resolveOwnerRepo(other)).toBeUndefined();
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

it("validates by schema and refuses credentials", () => {
  expect(validateDefault("snoozePresets", [{ kind: "after", minutes: 30 }]).ok).toBe(true);
  expect(validateDefault("snoozePresets", "nope").ok).toBe(false);
  expect(validateDefault("notASetting", 1).ok).toBe(false);
  expect(validateDefault("cloudSpeechCredentials", {}).ok).toBe(false);
  expect(validateDefault("providers", {}).ok).toBe(false);
});

it("promotes a default: writes, logs, and commits exactly the two files", async () => {
  const { root, home, repo } = makeOwner();
  try {
    NodeFS.writeFileSync(NodePath.join(repo, "other.txt"), "someone else's change");
    run(repo, "add", "other.txt");
    const result = await promoteDefault(
      { key: "snoozePresets", value: [{ kind: "after", minutes: 30 }] },
      { homeDir: home, push: false, now: new Date(2026, 10, 29, 9, 5) },
    );
    expect(result).toMatchObject({ changed: true, committed: true, pushed: false });
    expect(
      JSON.parse(NodeFS.readFileSync(NodePath.join(repo, "apps/slub/defaults.json"), "utf8")),
    ).toEqual({
      snoozePresets: [{ kind: "after", minutes: 30 }],
    });
    const log = NodeFS.readFileSync(NodePath.join(repo, "apps/slub/DEFAULTS_LOG.md"), "utf8");
    expect(log).toContain("- 2026-11-29 09:05 · snoozePresets · ");
    expect(log).toContain("→ 30 min");
    expect(run(repo, "show", "--name-only", "--format=%s", "HEAD").split("\n")).toEqual([
      "chore(slub): default snoozePresets → 30 min",
      "",
      "apps/slub/DEFAULTS_LOG.md",
      "apps/slub/defaults.json",
    ]);
    // The other agent's staged file is still staged, untouched.
    expect(run(repo, "diff", "--cached", "--name-only")).toBe("other.txt");

    const again = await promoteDefault(
      { key: "snoozePresets", value: [{ kind: "after", minutes: 30 }] },
      { homeDir: home, push: false },
    );
    expect(again).toMatchObject({ changed: false, committed: false });

    await expect(
      promoteDefault({ key: "providers", value: [] }, { homeDir: home, push: false }),
    ).rejects.toMatchObject({ message: expect.stringContaining("credentials") });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

it("reports a failed push without failing the promotion", async () => {
  const { root, home } = makeOwner();
  try {
    const result = await promoteDefault(
      { key: "snoozePresets", value: [{ kind: "after", minutes: 45 }] },
      { homeDir: home },
    );
    expect(result.committed).toBe(true);
    expect(result.pushed).toBe(false);
    expect(typeof result.pushError).toBe("string");
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

it("refuses to promote on a machine that is not the owner", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slub-notowner-"));
  try {
    await expect(
      promoteDefault({ key: "snoozePresets", value: [] }, { homeDir: root, push: false }),
    ).rejects.toMatchObject({ message: "This machine is not the Slub owner." });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
