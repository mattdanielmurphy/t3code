// @effect-diagnostics nodeBuiltinImport:off -- Shell tests use isolated homes and never build or install.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";
import manifest from "../overrides.json" with { type: "json" };
import { applyEdits } from "../scripts/overlay";

const slub = NodeURL.fileURLToPath(new URL("..", import.meta.url));
const script = NodePath.join(slub, "scripts/rebuild.sh");

it("applies the audited menu edits exactly once beside the macOS update item", () => {
  const entry = manifest.overrides.find((entry) =>
    entry.upstream.endsWith("/DesktopApplicationMenu.ts"),
  );
  expect(entry).toBeDefined();
  if (!entry) throw new Error("Missing update menu override");
  const source = NodeFS.readFileSync(NodePath.resolve(slub, "../..", entry.upstream), "utf8");
  const edited = applyEdits(source, entry);
  expect(edited.match(/label: "Update Slub Code Now"/g)).toHaveLength(1);
  expect(edited).toContain('runMenuEffect("update-slub-now", Effect.gen');
  expect(edited.indexOf('label: "Update Slub Code Now"')).toBeGreaterThan(
    edited.indexOf('if (environment.platform === "darwin") {\n      template.push'),
  );
});

function fixture() {
  NodeFS.mkdirSync(NodePath.join(slub, "tmp"), { recursive: true });
  const home = NodeFS.mkdtempSync(NodePath.join(slub, "tmp/rebuild-test-"));
  const bin = NodePath.join(home, ".local/share/vite-plus/fallback-bin");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, ".slub"));
  NodeFS.writeFileSync(NodePath.join(home, ".slub/rebuild.lock"), "");
  NodeFS.writeFileSync(
    NodePath.join(home, ".zprofile"),
    'export PATH="/usr/bin:/bin:/usr/sbin:/sbin"\n',
  );
  for (const tool of ["node", "bun", "vp"]) {
    NodeFS.writeFileSync(NodePath.join(bin, tool), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
  }
  return { home, bin, env: { ...process.env, HOME: home, ZDOTDIR: home, PATH: "/usr/bin:/bin" } };
}
function dryRun(env: NodeJS.ProcessEnv, ...args: string[]) {
  return NodeChildProcess.spawnSync("/bin/zsh", [script, "--dry-run", ...args], {
    env,
    encoding: "utf8",
    timeout: 10_000,
  });
}

it("bounds the updater log and starts the retained copy on a complete line", () => {
  const { home } = fixture();
  const log = NodePath.join(home, ".slub/self-update.log");
  const line = `${"test line ".repeat(64)}\n`;
  NodeFS.writeFileSync(log, line.repeat(9000) + "Last update marker\n");
  const result = NodeChildProcess.spawnSync("/bin/zsh", [
    "-c",
    'source "$1" && slub_bound_log "$2"',
    "test-log-trimming",
    NodePath.join(slub, "scripts/bound-log.sh"),
    log,
  ]);
  expect(result.status).toBe(0);
  const bytes = NodeFS.statSync(log).size;
  const retained = NodeFS.readFileSync(log, "utf8");
  expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(retained.startsWith(line)).toBe(true);
  expect(retained.endsWith("Last update marker\n")).toBe(true);
});

it("loads the login PATH, puts the working Node first and prints the ordered steps without running them", () => {
  const { env, bin } = fixture();
  const result = dryRun(env);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`PATH=${bin}:/usr/bin:/bin:/usr/sbin:/sbin`);
  expect(result.stdout).toContain(`node: ${bin}/node`);
  expect(result.stdout).toContain(`bun: ${bin}/bun; vp: ${bin}/vp`);
  expect(result.stdout).toMatch(
    /\(1 of 3\): building[\s\S]*bun run build[\s\S]*bun run package[\s\S]*\(3 of 3\): restarting[\s\S]*scripts\/switch-over.sh/,
  );
  expect(dryRun(env).status).toBe(0);
});

it.each(["build", "package"])(
  "reports a %s failure and never reaches installation, then releases its lock",
  (step) => {
    const { env } = fixture();
    const result = dryRun(env, `--fail-${step}`);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Rebuild failed, see ~/.slub/rebuild.log");
    expect(result.stdout).not.toContain("(3 of 3): restarting");
    expect(result.stdout).not.toContain("switch-over.sh");
    if (step === "build") expect(result.stdout).not.toContain("bun run package");
    expect(dryRun(env).status).toBe(0);
  },
);

it("refuses an overlapping rebuild without executing any steps", async () => {
  const { home, env } = fixture();
  const holder = NodeChildProcess.spawn(
    "/bin/zsh",
    [
      "-c",
      'zmodload zsh/system; zsystem flock -t 0 -f fd "$1"; echo ready; read answer',
      "lock-test",
      NodePath.join(home, ".slub/rebuild.lock"),
    ],
    { env },
  );
  try {
    await new Promise<void>((resolve) => holder.stdout.once("data", () => resolve()));
    const result = dryRun(env);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("already running");
    expect(result.stdout).not.toContain("bun run");
  } finally {
    const exit = new Promise<void>((resolve) => holder.once("exit", () => resolve()));
    holder.stdin.end("done\n");
    await exit;
  }
  expect(dryRun(env).status).toBe(0);
});
