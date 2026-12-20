// @effect-diagnostics nodeBuiltinImport:off -- Isolated status-file fixtures.
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { selfUpdatePresentation } from "../selfUpdateContract.ts";
import {
  checkSelfUpdateEffect,
  hasLocalUpdater,
  readSelfUpdateStatus,
} from "../selfUpdateServer.ts";

describe("Slub Code self-update presentation", () => {
  it.each([
    ["building", "checking", false],
    ["waiting", "downloaded", false],
    ["updating", "checking", true],
    ["failed", "idle", false],
  ] as const)("maps %s to existing %s state", (state, icon, disabled) => {
    expect(selfUpdatePresentation({ state, logPath: "log", installQueued: false })).toEqual({
      icon,
      disabled,
    });
  });
  it("disables the building pill once an install is queued", () => {
    expect(
      selfUpdatePresentation({ state: "building", logPath: "log", installQueued: true }),
    ).toEqual({ icon: "checking", disabled: true });
  });
  it("reports a queued install from the flag file", () => {
    const root = NodePath.resolve(import.meta.dirname, "../tmp");
    NodeFS.mkdirSync(root, { recursive: true });
    const parent = NodeFS.mkdtempSync(NodePath.join(root, "update-queued-"));
    const home = NodePath.join(parent, ".slub");
    const statusPath = NodePath.join(parent, ".local/state/selfupdate/slub-code.json");
    NodeFS.mkdirSync(NodePath.dirname(statusPath), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(home, "self-update"), { recursive: true });
    NodeFS.writeFileSync(
      statusPath,
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "building" }),
    );
    expect(readSelfUpdateStatus(home)?.installQueued).toBe(false);
    NodeFS.writeFileSync(NodePath.join(home, "self-update/install-when-ready"), "yes\n");
    expect(readSelfUpdateStatus(home)?.installQueued).toBe(true);
  });
  it("reads only recognized Slub Code states from the selected home", () => {
    const root = NodePath.resolve(import.meta.dirname, "../tmp");
    NodeFS.mkdirSync(root, { recursive: true });
    const parent = NodeFS.mkdtempSync(NodePath.join(root, "update-status-"));
    const home = NodePath.join(parent, ".slub");
    const statusPath = NodePath.join(parent, ".local/state/selfupdate/slub-code.json");
    NodeFS.mkdirSync(NodePath.dirname(statusPath), { recursive: true });
    NodeFS.writeFileSync(
      statusPath,
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "waiting" }),
    );
    expect(readSelfUpdateStatus(home)).toEqual({
      state: "waiting",
      logPath: NodePath.join(home, "self-update.log"),
      installQueued: false,
    });
    NodeFS.writeFileSync(
      statusPath,
      JSON.stringify({
        id: "ca.mattmurphy.slub",
        state: "waiting",
        since: 1797737484,
        reason: "work",
      }),
    );
    expect(readSelfUpdateStatus(home)).toMatchObject({
      readySince: 1797737484,
      waitReason: "work",
    });
    for (const contents of [
      "{broken",
      "null",
      JSON.stringify({ id: "another.app", state: "waiting" }),
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "unknown" }),
    ]) {
      NodeFS.writeFileSync(statusPath, contents);
      expect(readSelfUpdateStatus(home)).toBeNull();
    }
  });

  it("leaves upstream behavior active when missing or updated", () => {
    expect(selfUpdatePresentation(null)).toBeNull();
    expect(
      selfUpdatePresentation({ state: "updated", logPath: "log", installQueued: false }),
    ).toBeNull();
    expect(readSelfUpdateStatus("/nonexistent/slub-status-fixture/.slub")).toBeNull();
  });
});

it("checks the owner checkout and staged package without writing updater state", async () => {
  const root = NodePath.resolve(import.meta.dirname, "../tmp");
  NodeFS.mkdirSync(root, { recursive: true });
  const parent = NodeFS.mkdtempSync(NodePath.join(root, "update-check-"));
  try {
    const home = NodePath.join(parent, ".slub");
    const repo = NodePath.join(parent, "repo");
    const app = NodePath.join(parent, "Installed.app");
    const pendingApp = NodePath.join(parent, "Pending.app");
    const script = NodePath.join(repo, "apps/slub/scripts/self-update.sh");
    const work = NodePath.join(home, "self-update");
    NodeFS.mkdirSync(NodePath.dirname(script), { recursive: true });
    NodeFS.mkdirSync(home);
    NodeFS.copyFileSync(NodePath.join(import.meta.dirname, "../scripts/self-update.sh"), script);
    NodeFS.copyFileSync(
      NodePath.join(import.meta.dirname, "../scripts/bound-log.sh"),
      NodePath.join(NodePath.dirname(script), "bound-log.sh"),
    );
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "git",
        [
          "-C",
          repo,
          "-c",
          "user.name=Slub Test",
          "-c",
          "user.email=slub@example.test",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "core.hooksPath=/dev/null",
          ...args,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
    const commit = (message: string) => {
      git("commit", "--allow-empty", "-m", message);
      return git("rev-parse", "HEAD");
    };
    const stamp = (bundle: string, hash: string) => {
      const assets = NodePath.join(bundle, "Contents/Resources/app/apps/server/dist/client");
      NodeFS.mkdirSync(assets, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(assets, "slub-web.json"),
        JSON.stringify({ commit: hash }),
      );
    };
    const check = () => Effect.runPromise(checkSelfUpdateEffect(home, app));

    expect(hasLocalUpdater(home)).toBe(false);
    NodeFS.writeFileSync(NodePath.join(home, "owner.json"), JSON.stringify({ repo }));
    expect(hasLocalUpdater(home)).toBe(true);
    git("init", "-b", "slub");
    const installedCommit = commit("installed");
    stamp(app, installedCommit);
    expect(await check()).toBe("current");
    expect(NodeFS.readdirSync(home)).toEqual(["owner.json"]);
    const pendingCommit = commit("newer");
    expect(await check()).toBe("available");

    NodeFS.mkdirSync(work);
    NodeFS.writeFileSync(NodePath.join(work, "pending-commit"), pendingCommit);
    NodeFS.writeFileSync(NodePath.join(work, "pending-package"), pendingApp);
    stamp(pendingApp, installedCommit);
    expect(await check()).toBe("available");
    stamp(pendingApp, pendingCommit);
    // Even an existing install request must never be picked up by a read-only check.
    NodeFS.writeFileSync(NodePath.join(work, "install-when-ready"), "yes");
    expect(await check()).toBe("ready");
    expect(NodeFS.readdirSync(home).sort()).toEqual(["owner.json", "self-update"]);
    expect(NodeFS.readdirSync(work).sort()).toEqual([
      "install-when-ready",
      "pending-commit",
      "pending-package",
    ]);
    expect(NodeFS.readFileSync(NodePath.join(work, "install-when-ready"), "utf8")).toBe("yes");
    expect(NodeFS.existsSync(NodePath.join(parent, ".local"))).toBe(false);
    NodeFS.unlinkSync(NodePath.join(work, "install-when-ready"));
    NodeFS.mkdirSync(NodePath.join(home, "userdata"));
    NodeChildProcess.execFileSync("sqlite3", [
      NodePath.join(home, "userdata/statev2.sqlite"),
      "create table orchestration_v2_projection_runs(status text); insert into orchestration_v2_projection_runs values ('running');",
    ]);
    NodeChildProcess.execFileSync("/bin/zsh", [
      script,
      "--install-if-idle",
      "--home",
      home,
      "--app",
      app,
    ]);
    expect(readSelfUpdateStatus(home)?.state).toBe("waiting");
    expect(NodeFS.existsSync(NodePath.join(work, "install-when-ready"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(work, "previous-app"))).toBe(false);
    stamp(app, pendingCommit);
    expect(await check()).toBe("current");
  } finally {
    NodeFS.rmSync(parent, { recursive: true, force: true });
  }
}, 30_000);
