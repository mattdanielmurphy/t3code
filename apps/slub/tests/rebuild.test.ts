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
  if (!entry) throw new Error("Missing rebuild menu override");
  const source = NodeFS.readFileSync(NodePath.resolve(slub, "../..", entry.upstream), "utf8");
  const edited = applyEdits(source, entry);
  expect(edited.match(/label: "Rebuild and Restart…"/g)).toHaveLength(1);
  expect(edited).toContain('runMenuEffect("rebuild-and-restart", Effect.gen');
  expect(edited.indexOf('label: "Rebuild and Restart…"')).toBeGreaterThan(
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

it("loads the login PATH, puts the working Node first and prints the ordered steps without running them", () => {
  const { env, bin } = fixture();
  const result = dryRun(env);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`PATH=${bin}:/usr/bin:/bin:/usr/sbin:/sbin`);
  expect(result.stdout).toContain(`node: ${bin}/node`);
  expect(result.stdout).toContain(`bun: ${bin}/bun; vp: ${bin}/vp`);
  expect(result.stdout).toMatch(
    /Rebuilding Slub Code…[\s\S]*bun run build[\s\S]*bun run package[\s\S]*Restarting Slub Code[\s\S]*scripts\/switch-over.sh/,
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
    expect(result.stdout).not.toContain("Restarting Slub Code");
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
