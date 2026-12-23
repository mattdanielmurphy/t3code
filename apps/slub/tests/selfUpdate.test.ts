// @effect-diagnostics nodeBuiltinImport:off -- Shell script fixtures on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const root = NodePath.resolve(import.meta.dirname, "..");
const fixtures: string[] = [];
const write = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
};
const executable = (file: string, text: string) => {
  write(file, `#!/bin/zsh\nset -eu\n${text}\n`);
  NodeFS.chmodSync(file, 0o755);
};
afterEach(() => {
  // These are disposable fixtures under apps/slub/tmp, never live user data.
  for (const dir of fixtures.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

function fixture(installedKey = "same") {
  NodeFS.mkdirSync(NodePath.join(root, "tmp"), { recursive: true });
  const dir = NodeFS.mkdtempSync(NodePath.join(root, "tmp/self-update-"));
  fixtures.push(dir);
  const home = NodePath.join(dir, "home");
  const data = NodePath.join(home, ".slub");
  const repo = NodePath.join(dir, "checkout");
  const app = NodePath.join(dir, "Slub Code.app");
  const bin = NodePath.join(home, ".bun/bin");
  const calls = NodePath.join(dir, "calls");
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    FIXTURE: dir,
    SLUB_LAUNCH_CHECK_SECS: "0",
  };
  const command = (cmd: string, args: string[], cwd = repo) => {
    const result = NodeChildProcess.spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${cmd}: ${result.stderr} ${result.stdout}`);
    return result.stdout.trim();
  };
  write(NodePath.join(repo, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  write(NodePath.join(repo, "apps/slub/defaults.json"), "{}");
  for (const script of ["self-update.sh", "switch-over.sh"]) {
    const target = NodePath.join(repo, "apps/slub/scripts", script);
    write(target, NodeFS.readFileSync(NodePath.join(root, "scripts", script), "utf8"));
    NodeFS.chmodSync(target, 0o755);
  }
  write(NodePath.join(data, "owner.json"), JSON.stringify({ repo }));
  write(
    NodePath.join(app, "Contents/Resources/app/apps/server/dist/client/slub-web.json"),
    JSON.stringify({ key: installedKey }),
  );
  write(NodePath.join(app, "version"), "old");
  executable(
    NodePath.join(bin, "vp"),
    'print -r -- "vp $*" >> "$FIXTURE/calls"; mkdir -p node_modules',
  );
  executable(
    NodePath.join(bin, "bun"),
    `
if [[ "$1" == -e ]]; then echo same; exit; fi
print -r -- "bun $*" >> "$FIXTURE/calls"
[[ ! -f "$FIXTURE/fail-build" ]] || exit 1
if [[ "$2" == ship-web && "$3" != --from-build ]]; then
  mkdir -p "$HOME/.slub/web/1"
  touch "$HOME/.slub/web/1/index.html"
  printf '{"key":"same","commit":"%s"}' "$(git rev-parse HEAD)" > "$HOME/.slub/web/1/slub-web.json"
  ln -sfn 1 "$HOME/.slub/web/current"
fi
if [[ "$2" == build && -f "$FIXTURE/advance" ]]; then
  rm "$FIXTURE/advance"
  git -C "$FIXTURE/checkout" commit --allow-empty -qm moved
fi
if [[ "$2" == package && -f "$FIXTURE/numbered" ]]; then
  mkdir -p "$PWD/release/1000/Slub Code.app" "$PWD/release/2000/Slub Code.app" dist
  print -r -- "$PWD/release/2000/Slub Code.app" > dist/package-path.txt
elif [[ "$2" == package ]]; then
  mkdir -p "$PWD/release/new.app" dist
  echo new > "$PWD/release/new.app/version"
  print -r -- "$PWD/release/new.app" > dist/package-path.txt
fi`,
  );
  executable(
    NodePath.join(bin, "osascript"),
    `
if [[ "$2" == display* ]]; then print -r -- "notify $2" >> "$FIXTURE/calls"
elif [[ "$1" == -e ]]; then cat "$FIXTURE/front"; else
  print -r -- "quit $*" >> "$FIXTURE/calls"
  cat >/dev/null
fi`,
  );
  executable(NodePath.join(bin, "ioreg"), 'echo "HIDIdleTime = $(cat "$FIXTURE/idle")"');
  // Fixture directories have no Mach-O signature. An unsigned fixture reports no
  // hashes, so switch-over still exercises the copy and launch path.
  executable(NodePath.join(bin, "codesign"), "exit 0");
  executable(NodePath.join(bin, "lsappinfo"), "exit 0");
  executable(
    NodePath.join(bin, "open"),
    `
print -r -- "open $*" >> "$FIXTURE/calls"
if [[ -f "$FIXTURE/runtime-next" ]]; then cp "$FIXTURE/runtime-next" "$HOME/.slub/userdata/server-runtime.json"; fi`,
  );
  executable(NodePath.join(bin, "launchctl"), 'print -r -- "launchctl $*" >> "$FIXTURE/calls"');
  write(NodePath.join(dir, "idle"), "0");
  write(NodePath.join(dir, "front"), "ca.mattmurphy.slub");
  NodeFS.mkdirSync(NodePath.join(data, "userdata"), { recursive: true });
  command("sqlite3", [
    NodePath.join(data, "userdata/statev2.sqlite"),
    "create table orchestration_v2_projection_runs (status text, payload_json text default '{}'); insert into orchestration_v2_projection_runs (status) values ('running');",
  ]);
  command("git", ["init", "-b", "slub"]);
  command("git", ["config", "user.email", "test@example.invalid"]);
  command("git", ["config", "user.name", "Self update test"]);
  command("git", ["add", "."]);
  command("git", ["commit", "-qm", "fixture"]);
  const sha = command("git", ["rev-parse", "HEAD"]);
  const script = NodePath.join(root, "scripts/self-update.sh");
  const args = [script, "--home", data, "--app", app, "--health-timeout", "1", "--settle", "0"];
  const tick = (...extra: string[]) => command("zsh", [...args, ...extra]);
  const status = () =>
    JSON.parse(
      NodeFS.readFileSync(NodePath.join(home, ".local/state/selfupdate/slub-code.json"), "utf8"),
    );
  const log = () => (NodeFS.existsSync(calls) ? NodeFS.readFileSync(calls, "utf8") : "");
  const flag = NodePath.join(data, "self-update/install-when-ready");
  const idle = () =>
    command("sqlite3", [
      NodePath.join(data, "userdata/statev2.sqlite"),
      "delete from orchestration_v2_projection_runs;",
    ]);
  return {
    dir,
    home,
    data,
    repo,
    app,
    bin,
    env,
    command,
    sha,
    script,
    args,
    tick,
    status,
    log,
    idle,
    flag,
  };
}

/** Runs the updater with a fixture web server answering the post-install health probe. */
async function runHealthy(f: ReturnType<typeof fixture>, ...extra: string[]) {
  const server = NodeHttp.createServer((_req, res) => res.end("ready"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing address");
    write(
      NodePath.join(f.dir, "runtime-next"),
      JSON.stringify({ pid: process.pid, port: address.port, startedAt: "new" }),
    );
    const child = NodeChildProcess.spawn("zsh", [...f.args, ...extra], { cwd: f.repo, env: f.env });
    return await new Promise((resolve) => child.on("exit", resolve));
  } finally {
    server.close();
  }
}
const installedStamp = (f: ReturnType<typeof fixture>, stamp: object) =>
  write(
    NodePath.join(f.app, "Contents/Resources/app/apps/server/dist/client/slub-web.json"),
    JSON.stringify(stamp),
  );
const commitFile = (f: ReturnType<typeof fixture>, name: string) => {
  write(NodePath.join(f.repo, name), name);
  f.command("git", ["add", name]);
  f.command("git", ["commit", "-qm", name]);
  return f.command("git", ["rev-parse", "HEAD"]);
};

describe("local self updater", () => {
  it("installs into a fully quit Mac host without reopening it", () => {
    const f = fixture("different");
    // Rows left "running" by a quit server are stale: nothing of Slub Code is running.
    write(NodePath.join(f.data, "menu-bar-quit"), "123");
    f.tick();
    expect(f.status().state).toBe("updated");
    expect(f.status().message).toContain("while closed");
    expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8").trim()).toBe("new");
    expect(f.log()).not.toContain("open ");
    expect(f.log()).not.toContain("quit ");
    expect(NodeFS.existsSync(NodePath.join(f.data, "self-update/pending-commit"))).toBe(false);
  });

  it("keeps waiting when a quit host's server is still answering", () => {
    const f = fixture("different");
    write(NodePath.join(f.data, "menu-bar-quit"), "123");
    write(
      NodePath.join(f.data, "userdata/server-runtime.json"),
      JSON.stringify({ pid: process.pid, port: 1, startedAt: "old" }),
    );
    f.tick();
    expect(f.status().state).toBe("waiting");
    expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8").trim()).toBe("old");
    expect(f.log()).not.toContain("open ");
  });

  it("ships slub combined with a private build already serving, never dropping it", () => {
    const f = fixture("same");
    f.command("git", ["checkout", "-qb", "private/served"]);
    const served = commitFile(f, "served-change");
    f.command("git", ["checkout", "-q", "slub"]);
    const web = NodePath.join(f.data, "web");
    write(NodePath.join(web, "0/index.html"), "client");
    write(NodePath.join(web, "0/slub-web.json"), JSON.stringify({ key: "same", commit: served }));
    NodeFS.symlinkSync("0", NodePath.join(web, "current"));
    const next = commitFile(f, "slub-change");
    f.tick();
    const shipped = JSON.parse(
      NodeFS.readFileSync(NodePath.join(web, "current/slub-web.json"), "utf8"),
    ).commit;
    for (const parent of [served, next]) {
      f.command("git", ["merge-base", "--is-ancestor", parent, shipped]);
    }
    expect(f.command("git", ["rev-parse", "refs/slub-updater/served"])).toBe(shipped);
    expect(f.command("git", ["rev-parse", "slub"])).toBe(next);
    expect(f.status().state).toBe("updated");
    // The next tick sees slub inside the served build and does nothing.
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
  });

  it("rebuilds a waiting package that lacks a private build served since", () => {
    const f = fixture("different");
    f.command("git", ["checkout", "-qb", "private/served"]);
    const served = commitFile(f, "served-change");
    f.command("git", ["checkout", "-q", "slub"]);
    const next = commitFile(f, "slub-change");
    f.tick();
    const packaged = NodeFS.readFileSync(
      NodePath.join(f.data, "self-update/pending-package"),
      "utf8",
    ).trim();
    write(
      NodePath.join(packaged, "Contents/Resources/app/apps/server/dist/client/slub-web.json"),
      JSON.stringify({ key: "same", commit: next }),
    );
    const web = NodePath.join(f.data, "web");
    write(NodePath.join(web, "0/index.html"), "client");
    write(
      NodePath.join(web, "0/slub-web.json"),
      JSON.stringify({ key: "different", commit: served }),
    );
    NodeFS.symlinkSync("0", NodePath.join(web, "current"));
    f.idle();
    f.tick("--install-if-idle");
    expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8").trim()).toBe("old");
    expect(f.log().match(/bun run package/g)).toHaveLength(1);
    f.tick();
    expect(f.log().match(/bun run package/g)).toHaveLength(2);
    for (const parent of [served, next]) {
      f.command("git", ["merge-base", "--is-ancestor", parent, "refs/slub-updater/served"]);
    }
  });

  it("waits with a visible status when slub conflicts with the served build", () => {
    const f = fixture("same");
    f.command("git", ["checkout", "-qb", "private/served"]);
    write(NodePath.join(f.repo, "shared.txt"), "private");
    f.command("git", ["add", "shared.txt"]);
    f.command("git", ["commit", "-qm", "private"]);
    const served = f.command("git", ["rev-parse", "HEAD"]);
    f.command("git", ["checkout", "-q", "slub"]);
    const web = NodePath.join(f.data, "web");
    write(NodePath.join(web, "0/index.html"), "client");
    write(NodePath.join(web, "0/slub-web.json"), JSON.stringify({ key: "same", commit: served }));
    NodeFS.symlinkSync("0", NodePath.join(web, "current"));
    write(NodePath.join(f.repo, "shared.txt"), "slub");
    f.command("git", ["add", "shared.txt"]);
    f.command("git", ["commit", "-qm", "slub"]);
    f.tick();
    expect(f.status()).toMatchObject({ state: "waiting", reason: "served" });
    expect(f.log()).not.toContain("ship-web");
    expect(NodeFS.readlinkSync(NodePath.join(web, "current"))).toBe("0");
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
  });

  it("supersedes a pending package when slub advances", () => {
    const f = fixture("different");
    f.tick();
    const next = commitFile(f, "next");
    executable(
      NodePath.join(f.bin, "sleep"),
      'cp "$HOME/.local/state/selfupdate/slub-code.json" "$FIXTURE/settling.json"',
    );
    f.tick("--settle", "30");
    // The previous package cannot be installed during the branch settling delay.
    const settling = NodeFS.readFileSync(NodePath.join(f.dir, "settling.json"), "utf8");
    expect(JSON.parse(settling).state).toBe("building");
    expect(f.status().state).toBe("waiting");
    expect(
      NodeFS.readFileSync(NodePath.join(f.data, "self-update/pending-commit"), "utf8").trim(),
    ).toBe(next);
    expect(f.log().match(/bun run build/g)).toHaveLength(2);
  });

  it("keeps a finished package when only documents changed, then rebuilds for code", () => {
    const f = fixture("different");
    f.tick();
    const pending = () =>
      NodeFS.readFileSync(NodePath.join(f.data, "self-update/pending-commit"), "utf8").trim();
    const docs = commitFile(f, "IDEAS.md");
    f.tick();
    expect(f.log().match(/bun run build/g)).toHaveLength(1);
    expect(f.status().state).toBe("waiting");
    expect(pending()).toBe(docs);
    const code = commitFile(f, "code.ts");
    f.tick();
    expect(f.log().match(/bun run build/g)).toHaveLength(2);
    expect(pending()).toBe(code);
  });

  it("does not rebuild an installed app for a docs-only commit", () => {
    const f = fixture("different");
    installedStamp(f, { key: "different", commit: f.sha });
    commitFile(f, "NOTES.md");
    f.tick();
    expect(f.log()).not.toContain("bun run");
    expect(f.status().message).toBe("Slub Code is up to date");
  });

  it.each([false, true])(
    "never downgrades to a pending package the installed app already contains (legacy stamp: %s)",
    (legacy) => {
      const f = fixture("different");
      f.tick();
      const installed = commitFile(f, "installed");
      commitFile(f, "newer");
      installedStamp(
        f,
        legacy
          ? { key: "different", stamp: `Nov 30 15:17 · ${installed.slice(0, 10)}+` }
          : { key: "different", commit: installed },
      );
      f.tick();
      expect(f.log().match(/bun run build/g)).toHaveLength(2);
      expect(
        NodeFS.readFileSync(NodePath.join(f.data, "self-update/pending-commit"), "utf8").trim(),
      ).toBe(f.command("git", ["rev-parse", "HEAD"]));
    },
  );

  it("drops a stale pending package when the installed app already has slub", () => {
    const f = fixture("different");
    f.tick();
    installedStamp(f, { key: "different", commit: f.sha });
    f.tick();
    expect(NodeFS.existsSync(NodePath.join(f.data, "self-update/pending-commit"))).toBe(false);
    expect(f.status().message).toBe("Slub Code is up to date");
    expect(f.log().match(/bun run build/g)).toHaveLength(1);
  });

  it("builds the newer commit when slub moves during a build", () => {
    const f = fixture("different");
    write(NodePath.join(f.dir, "advance"), "yes");
    f.tick();
    expect(f.log().match(/bun run build/g)).toHaveLength(2);
    expect(
      NodeFS.readFileSync(NodePath.join(f.data, "self-update/pending-commit"), "utf8").trim(),
    ).toBe(f.command("git", ["rev-parse", "HEAD"]));
  });

  it("waits for slub to be still before building, but not when asked to install", () => {
    const f = fixture("different");
    executable(NodePath.join(f.bin, "sleep"), 'print -r -- "sleep $*" >> "$FIXTURE/calls"');
    f.command("zsh", [f.script, "--home", f.data, "--app", f.app, "--health-timeout", "1"]);
    expect(f.log().match(/^sleep 5$/gm)!.length).toBeGreaterThanOrEqual(10);
    expect(f.log()).toContain("bun run build");
    const g = fixture("different");
    executable(NodePath.join(g.bin, "sleep"), 'print -r -- "sleep $*" >> "$FIXTURE/calls"');
    g.command("zsh", [
      g.script,
      "--home",
      g.data,
      "--app",
      g.app,
      "--health-timeout",
      "1",
      "--install-now",
    ]);
    expect(g.log()).not.toContain("sleep 5");
    expect(g.log()).toContain("bun run build");
  });

  it("runs the newest committed switch-over script, not an old one", () => {
    const f = fixture("different");
    f.tick();
    executable(
      NodePath.join(f.repo, "apps/slub/scripts/switch-over.sh"),
      'print -r -- "current switch" >> "$FIXTURE/calls"; exit 1',
    );
    f.command("git", ["commit", "-qam", "switch"]);
    f.idle();
    expect(() => f.tick("--install-now")).toThrow();
    expect(f.log()).toContain("current switch");
  });

  it("install-now builds the newest commit and installs it as soon as it is ready", async () => {
    const f = fixture("different");
    f.idle();
    expect(await runHealthy(f, "--install-now")).toBe(0);
    expect(f.status().state).toBe("updated");
    expect(f.log().match(/bun run build/g)).toHaveLength(1);
    expect(f.log()).toContain("open -g -j");
    expect(f.log()).toContain("Building the newest Slub Code update. It waits for active threads.");
    expect(f.log()).toContain("Installing the ready Slub Code update");
    expect(NodeFS.existsSync(f.flag)).toBe(false);
  });

  it("a tick installs right after its build when an install was queued mid-build", async () => {
    const f = fixture("different");
    f.idle();
    write(f.flag, "yes");
    expect(await runHealthy(f)).toBe(0);
    expect(f.log()).toContain("open -g -j");
    expect(NodeFS.existsSync(f.flag)).toBe(false);
  });

  it("leaves the install flag queued after waiting for a busy updater", async () => {
    const f = fixture("different");
    const child = NodeChildProcess.spawn(
      "zsh",
      [
        "-c",
        'zmodload zsh/system; touch "$1"; zsystem flock -f fd "$1"; echo ready; read answer',
        "lock",
        NodePath.join(f.data, "self-update.lock"),
      ],
      { env: f.env },
    );
    await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
    try {
      Object.assign(f.env, { SLUB_INSTALL_LOCK_WAIT: "0" });
      f.tick("--install-now");
      expect(NodeFS.existsSync(f.flag)).toBe(true);
      expect(f.log()).toContain("notify display notification");
      expect(f.log()).not.toContain("bun run build");
    } finally {
      child.stdin.end("done\n");
      await new Promise((resolve) => child.on("exit", resolve));
    }
  });

  it("install-now ships web-only changes without a restart", () => {
    const f = fixture("same");
    f.tick("--install-now");
    expect(f.log()).toContain("bun run ship-web");
    expect(f.log()).not.toContain("open ");
    expect(f.status().state).toBe("updated");
    expect(NodeFS.existsSync(f.flag)).toBe(false);
  });

  it("install-now says so when already up to date", () => {
    const f = fixture("different");
    installedStamp(f, { key: "different", commit: f.sha });
    f.tick("--install-now");
    expect(f.log()).not.toContain("bun run build");
    expect(f.status().message).toBe("Slub Code is up to date");
    expect(f.log()).toContain("Slub Code is up to date");
    expect(NodeFS.existsSync(f.flag)).toBe(false);
  });

  it("a failed install-now clears the flag", () => {
    const f = fixture("different");
    write(NodePath.join(f.dir, "fail-build"), "yes");
    expect(() => f.tick("--install-now")).toThrow();
    expect(NodeFS.existsSync(f.flag)).toBe(false);
    expect(f.status().state).toBe("failed");
  });

  it("switch-over clones the package and only stops the process inside the app", () => {
    const f = fixture("different");
    write(NodePath.join(f.app, "Contents/Info.plist"), "<plist/>");
    executable(
      NodePath.join(f.bin, "cp"),
      'print -r -- "cp $*" >> "$FIXTURE/calls"; exec /bin/cp "$@"',
    );
    write(NodePath.join(f.data, "menu-bar-hidden"), "1");
    const outsider = NodeChildProcess.spawn("sleep", ["300"]);
    executable(NodePath.join(f.bin, "lsappinfo"), `echo '"pid"=${outsider.pid}'`);
    try {
      const pkg = NodePath.join(f.dir, "package.app");
      write(NodePath.join(pkg, "version"), "new");
      f.command("zsh", [
        NodePath.join(f.repo, "apps/slub/scripts/switch-over.sh"),
        "--detached",
        "--background",
        "--home",
        f.data,
        "--app",
        f.app,
        "--package",
        pkg,
      ]);
      expect(f.log()).toContain("cp -c -R");
      expect(f.log()).toContain("--args --slub-background");
      expect(f.log()).not.toContain("quit ");
      expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8").trim()).toBe("new");
      expect(() => process.kill(outsider.pid!, 0)).not.toThrow();
    } finally {
      outsider.kill();
    }
  });

  it("switch-over reopens the new app when it quits right after launch", () => {
    const f = fixture("different");
    const pkg = NodePath.join(f.dir, "package.app");
    write(NodePath.join(pkg, "version"), "new");
    // The first open "quits" (no pid); the second one stays up.
    executable(
      NodePath.join(f.bin, "open"),
      'print -r -- "open $*" >> "$FIXTURE/calls"; [[ -f "$FIXTURE/opened" ]] && touch "$FIXTURE/up"; touch "$FIXTURE/opened"',
    );
    executable(NodePath.join(f.bin, "lsappinfo"), '[[ -f "$FIXTURE/up" ]] && echo \'"pid"=\'$$');
    executable(
      NodePath.join(f.bin, "ps"),
      `if [[ "$*" == "-p "* ]]; then print -r -- "${f.app}/Contents/MacOS/Slub"; else exec /bin/ps "$@"; fi`,
    );
    const result = NodeChildProcess.spawnSync(
      "zsh",
      [
        NodePath.join(f.repo, "apps/slub/scripts/switch-over.sh"),
        "--detached",
        "--home",
        f.data,
        "--app",
        f.app,
        "--package",
        pkg,
      ],
      { env: { ...f.env, SLUB_LAUNCH_CHECK_SECS: "1" }, encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("try 1 of 3");
    expect(f.log().match(/^open /gm)).toHaveLength(2);
  });

  it("ships the local branch from a detached worktree once, ignoring owner edits", () => {
    const f = fixture();
    write(NodePath.join(f.repo, "pnpm-lock.yaml"), "uncommitted owner changes");
    f.tick("--now");
    expect(f.status().state).toBe("updated");
    expect(f.log()).toContain("bun run ship-web --home");
    expect(f.log()).not.toContain("open ");
    expect(NodeFS.readFileSync(NodePath.join(f.repo, "pnpm-lock.yaml"), "utf8")).toBe(
      "uncommitted owner changes",
    );
    const tree = NodePath.join(f.dir, "slub-code-update");
    expect(f.command("git", ["rev-parse", "HEAD"], tree)).toBe(f.sha);
    expect(f.command("git", ["branch", "--show-current"], tree)).toBe("");
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
    write(NodePath.join(f.repo, "next"), "next");
    f.command("git", ["add", "next"]);
    f.command("git", ["commit", "-qm", "next"]);
    f.tick();
    expect(f.log().match(/vp i/g)).toHaveLength(1);
    write(NodePath.join(f.repo, "pnpm-lock.yaml"), "lockfileVersion: 10\n");
    f.command("git", ["add", "pnpm-lock.yaml"]);
    f.command("git", ["commit", "-qm", "dependency change"]);
    f.tick();
    expect(f.log().match(/vp i/g)).toHaveLength(2);
  });

  it("keeps a package pending while busy or frontmost, then swaps in the background", async () => {
    const f = fixture("different");
    f.tick();
    expect(f.status().state).toBe("waiting");
    expect(f.log()).not.toContain("quit ");
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
    f.idle();
    f.tick();
    expect(f.status().state).toBe("waiting");
    write(NodePath.join(f.dir, "front"), "com.apple.finder");
    const server = NodeHttp.createServer((_req, res) => res.end("ready"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("missing address");
      write(
        NodePath.join(f.dir, "runtime-next"),
        JSON.stringify({ pid: process.pid, port: address.port, startedAt: "new" }),
      );
      // Async child lets the fixture HTTP server answer the health probe.
      const child = NodeChildProcess.spawn("zsh", f.args, { cwd: f.repo, env: f.env });
      expect(await new Promise((resolve) => child.on("exit", resolve))).toBe(0);
      expect(f.status().state).toBe("updated");
      expect(f.log()).toContain("open -g -j");
      expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8").trim()).toBe("new");
      const backup = NodeFS.readFileSync(
        NodePath.join(f.data, "self-update/last-previous-app"),
        "utf8",
      ).trim();
      expect(NodeFS.readFileSync(NodePath.join(backup, "version"), "utf8")).toBe("old");
      // The rollback copy stays in the data directory; nothing is parked in the Trash.
      expect(NodePath.dirname(backup)).toBe(NodePath.join(f.data, "rollback"));
      expect(NodeFS.existsSync(NodePath.join(f.home, ".Trash"))).toBe(false);
      expect(f.log().match(/bun run build/g)).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it("publishes the client independently and keeps the original ready time across busy ticks", async () => {
    const f = fixture("different");
    f.tick();
    expect(f.log()).toContain("bun run ship-web --from-build");
    const pending = NodePath.join(f.data, "self-update/pending-commit");
    const earlier = 1_700_000_000;
    NodeFS.utimesSync(pending, earlier, earlier);
    f.tick("--install-now");
    expect(f.status()).toMatchObject({ state: "waiting", reason: "work", since: earlier });
    expect(f.log()).not.toContain("open ");
    expect(NodeFS.existsSync(f.flag)).toBe(true);
    f.idle();
    expect(await runHealthy(f)).toBe(0);
    expect(f.status().state).toBe("updated");
    expect(f.log().match(/bun run build/g)).toHaveLength(1);
  });

  it("installs with held messages still queued, but waits for a runnable queue", async () => {
    const f = fixture("different");
    f.idle();
    const db = NodePath.join(f.data, "userdata/statev2.sqlite");
    f.command("sqlite3", [
      db,
      `insert into orchestration_v2_projection_runs values ('queued', '{"queueHeld":true}'), ('queued', '{}');`,
    ]);
    f.tick("--install-now");
    expect(f.status()).toMatchObject({ state: "waiting", reason: "work" });
    expect(f.log()).not.toContain("open ");
    f.command("sqlite3", [
      db,
      `delete from orchestration_v2_projection_runs where payload_json = '{}';`,
    ]);
    expect(await runHealthy(f)).toBe(0);
    expect(f.status().state).toBe("updated");
    expect(
      f.command("sqlite3", [
        db,
        "select status, payload_json from orchestration_v2_projection_runs;",
      ]),
    ).toBe('queued|{"queueHeld":true}');
  });

  it("checks again at quit if a turn starts during signing verification", () => {
    const f = fixture("different");
    f.idle();
    executable(
      NodePath.join(f.bin, "lsappinfo"),
      `sqlite3 "$HOME/.slub/userdata/statev2.sqlite" "insert into orchestration_v2_projection_runs (status) values ('starting');"`,
    );
    f.tick("--install-now");
    expect(f.status().state).toBe("waiting");
    expect(f.log()).not.toContain("open ");
    expect(NodeFS.existsSync(NodePath.join(f.data, "self-update/previous-app"))).toBe(false);
  });

  it("does not count a stale or mixed web link as a native install", () => {
    const f = fixture("installed");
    const web = NodePath.join(f.data, "web");
    write(NodePath.join(web, "1/index.html"), "client");
    NodeFS.symlinkSync("1", NodePath.join(web, "current"));
    for (const stamp of [{ key: "stale" }, { key: "next", targetKey: "installed" }]) {
      write(NodePath.join(web, "1/slub-web.json"), JSON.stringify({ ...stamp, commit: f.sha }));
      expect(f.tick("--check")).toBe("available");
    }
    f.tick();
    expect(f.status().state).toBe("waiting");
  });

  it("an install click waits out a quick tick that holds the lock instead of being lost", async () => {
    const f = fixture("different");
    f.tick();
    expect(f.status().state).toBe("waiting");
    const server = NodeHttp.createServer((_req, res) => res.end("ready"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    f.idle();
    const holder = NodeChildProcess.spawn("zsh", [
      "-c",
      'zmodload zsh/system; zsystem flock -f fd "$1"; print held; sleep 2',
      "zsh",
      NodePath.join(f.data, "self-update.lock"),
    ]);
    try {
      await new Promise((resolve) => holder.stdout.once("data", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("missing address");
      write(
        NodePath.join(f.dir, "runtime-next"),
        JSON.stringify({ pid: process.pid, port: address.port, startedAt: "new" }),
      );
      const child = NodeChildProcess.spawn("zsh", [...f.args, "--install-now"], {
        cwd: f.repo,
        env: f.env,
      });
      expect(await new Promise((resolve) => child.on("exit", resolve))).toBe(0);
      expect(f.status().state).toBe("updated");
      expect(f.log()).toContain("open -g -j");
    } finally {
      holder.kill();
      server.close();
    }
  });

  it("rolls back an unresponsive package and does not retry that commit", () => {
    const f = fixture("different");
    f.idle();
    write(NodePath.join(f.dir, "idle"), "600000000000");
    f.tick();
    expect(f.status().state).toBe("failed");
    expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8")).toBe("old");
    expect(f.log().match(/open -g -j/g)).toHaveLength(2);
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
  });

  it("records build failures without touching the installed app", () => {
    const f = fixture("different");
    write(NodePath.join(f.dir, "fail-build"), "yes");
    expect(() => f.tick()).toThrow();
    expect(f.status().state).toBe("failed");
    expect(f.log()).not.toContain("quit ");
    const before = f.log();
    f.tick();
    expect(f.log()).toBe(before);
  });

  it("fails closed when the read-only database cannot be queried", () => {
    const f = fixture("different");
    f.command("sqlite3", [
      NodePath.join(f.data, "userdata/statev2.sqlite"),
      "drop table orchestration_v2_projection_runs;",
    ]);
    write(NodePath.join(f.dir, "idle"), "600000000000");
    f.tick();
    expect(f.status().state).toBe("waiting");
    expect(f.log()).not.toContain("quit ");
  });

  it.each(["self-update.lock", "rebuild.lock"])("exits quietly with %s held", async (lock) => {
    const f = fixture();
    const child = NodeChildProcess.spawn(
      "zsh",
      [
        "-c",
        'zmodload zsh/system; touch "$1"; zsystem flock -f fd "$1"; echo ready; read answer',
        "lock",
        NodePath.join(f.data, lock),
      ],
      { env: f.env },
    );
    await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
    try {
      f.tick();
      expect(f.log()).toBe("");
    } finally {
      child.stdin.end("done\n");
      await new Promise((resolve) => child.on("exit", resolve));
    }
  });

  it("writes an opt-in five-minute launch agent and deletes it on uninstall", () => {
    const f = fixture();
    f.tick("--install");
    const plist = NodePath.join(f.home, "Library/LaunchAgents/cc.slub.self-update.plist");
    const text = NodeFS.readFileSync(plist, "utf8");
    expect(text).toContain("<integer>300</integer>");
    expect(text).toContain("<key>WatchPaths</key>");
    expect(text).toContain(".git/logs/refs/heads/slub");
    expect(text).toMatch(/<key>RunAtLoad<\/key>\s*<false\/>/);
    expect(text).toContain(fallbackPath(f.home));
    f.tick("--uninstall");
    expect(NodeFS.existsSync(plist)).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(f.home, ".Trash"))).toBe(false);
  });

  it("keeps exactly one rollback copy of the replaced app, outside the Trash", () => {
    const f = fixture();
    const switchOver = NodePath.join(root, "scripts/switch-over.sh");
    for (const version of ["second", "third"]) {
      const app = NodePath.join(f.dir, `packages/${version}/Slub Code.app`);
      write(NodePath.join(app, "version"), version);
      f.command("zsh", [
        switchOver,
        "--detached",
        "--home",
        f.data,
        "--app",
        f.app,
        "--package",
        app,
      ]);
    }
    expect(NodeFS.readFileSync(NodePath.join(f.app, "version"), "utf8")).toBe("third");
    const copies = NodeFS.readdirSync(NodePath.join(f.data, "rollback"));
    expect(copies).toHaveLength(1);
    const kept = NodePath.join(f.data, "rollback", copies[0]!, "version");
    expect(NodeFS.readFileSync(kept, "utf8")).toBe("second");
    expect(NodeFS.existsSync(NodePath.join(f.home, ".Trash"))).toBe(false);
  });

  it("deletes older packages after a build and names build output found in the Trash", () => {
    const f = fixture("different");
    write(NodePath.join(f.dir, "numbered"), "");
    const leftover = NodePath.join(f.home, ".Trash/slub-build-1/marker");
    write(leftover, "");
    f.tick();
    const release = NodePath.join(f.dir, "slub-code-update/apps/slub/release");
    expect(NodeFS.readdirSync(release)).toEqual(["2000"]);
    const log = NodeFS.readFileSync(NodePath.join(f.data, "self-update.log"), "utf8");
    expect(log).toContain("Disk guard: deleting older package 1000");
    expect(log).toMatch(/Disk guard: updater output is \d+ MB/);
    expect(log).toContain("1 Slub build leftovers reached the Trash in the last day");
    // The guard reports the Trash but never changes it.
    expect(NodeFS.existsSync(leftover)).toBe(true);
  });

  it("says when macOS hides the Trash from the updater instead of reporting it clean", () => {
    const f = fixture("different");
    const trash = NodePath.join(f.home, ".Trash");
    NodeFS.mkdirSync(trash, { recursive: true });
    NodeFS.chmodSync(trash, 0o000);
    try {
      f.tick();
    } finally {
      NodeFS.chmodSync(trash, 0o755);
    }
    const log = NodeFS.readFileSync(NodePath.join(f.data, "self-update.log"), "utf8");
    expect(log).toContain("Disk guard: macOS does not let the updater read the Trash");
  });
});

function fallbackPath(home: string) {
  return `${home}/.local/share/vite-plus/fallback-bin`;
}
