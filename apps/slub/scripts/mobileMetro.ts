// @effect-diagnostics nodeBuiltinImport:off -- Local dev-server launcher; runs outside an Effect runtime.
// Runs Metro for the staged iOS build (dev server, or a one-shot release bundle) under Node with a
// memory watchdog. Why: on 2026-12-11 Bun-run Metro reached ~30 GB twice and pushed the Mac into
// swap; under Node with 2 workers and a capped heap, one process still grew past 8 GB off-heap in
// both modes (dev server 10.6 GB, export:embed 9.9 GB). The cause is unsolved, so both modes refuse
// to start without --allow-host-bundling.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { loadSlubPublicEnvironment, readRelayEnv } from "./relayEnv.ts";
import { slub } from "./paths.ts";

const GB = 1024 ** 3;

/** Pid of root plus every descendant, from one `ps` snapshot, with the summed resident memory. */
export function sampleProcessTree(root: number): { pids: number[]; rssBytes: number } {
  const listing = NodeChildProcess.execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss="], {
    encoding: "utf8",
  });
  const children = new Map<number, number[]>();
  const rss = new Map<number, number>();
  for (const line of listing.split("\n")) {
    const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number);
    if (!pid || ppid === undefined || kb === undefined) continue;
    rss.set(pid, kb * 1024);
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  if (!rss.has(root)) return { pids: [], rssBytes: 0 };
  const pids: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    pids.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return { pids, rssBytes: pids.reduce((sum, pid) => sum + (rss.get(pid) ?? 0), 0) };
}

function killTree(root: number, known: number[]) {
  // Re-sample so descendants forked since the last tick die too; the group kill catches stragglers.
  const pids = new Set([...known, ...sampleProcessTree(root).pids]);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  try {
    process.kill(-root, "SIGKILL");
  } catch {
    // No process group left.
  }
}

/**
 * Runs `command` in its own process group, logs the tree's summed RSS every `intervalMs`, and kills
 * the whole tree with SIGKILL when it passes `limitBytes` or when this process exits or is
 * interrupted. Resolves with the exit code to use: non-zero when the watchdog fired.
 */
export function runWatched(options: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  limitBytes: number;
  logPath: string;
  intervalMs?: number;
}): Promise<number> {
  NodeFS.mkdirSync(NodePath.dirname(options.logPath), { recursive: true });
  const child = NodeChildProcess.spawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: "inherit",
    detached: true,
  });
  const root = child.pid!;
  let known: number[] = [root];
  let peak = 0;
  let fired = false;
  const log = (line: string) =>
    NodeFS.appendFileSync(options.logPath, `${new Date().toISOString()} ${line}\n`);
  log(`start pid ${root} limit ${(options.limitBytes / GB).toFixed(2)} GB: ${options.command}`);
  const cleanup = () => killTree(root, known);
  const onSignal = (signal: NodeJS.Signals) => {
    log(`launcher got ${signal}; killing tree`);
    cleanup();
    process.exit(130);
  };
  process.on("exit", cleanup);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);
  const timer = setInterval(() => {
    const sample = sampleProcessTree(root);
    if (sample.pids.length > 0) known = sample.pids;
    peak = Math.max(peak, sample.rssBytes);
    log(
      `rss ${(sample.rssBytes / GB).toFixed(3)} GB peak ${(peak / GB).toFixed(3)} GB procs ${sample.pids.length}`,
    );
    if (sample.rssBytes > options.limitBytes) {
      fired = true;
      log(`LIMIT exceeded; SIGKILL ${known.length} processes`);
      console.error(
        `\nWatchdog: process tree used ${(sample.rssBytes / GB).toFixed(2)} GB, over the ${(options.limitBytes / GB).toFixed(2)} GB limit. Killed it. Log: ${options.logPath}`,
      );
      cleanup();
    }
  }, options.intervalMs ?? 2000);
  return new Promise((resolve) => {
    child.on("exit", (code, signal) => {
      clearInterval(timer);
      cleanup();
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      process.off("SIGHUP", onSignal);
      process.off("exit", cleanup);
      log(`exit code ${code} signal ${signal} peak ${(peak / GB).toFixed(3)} GB`);
      resolve(fired ? 3 : (code ?? 1));
    });
  });
}

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function stagedMobile() {
  const mobile = NodePath.join(slub, "tmp/mobile-build/apps/mobile");
  if (!NodeFS.existsSync(NodePath.join(mobile, "node_modules/expo/bin/cli"))) {
    throw new Error("No staged mobile build; run `bun apps/slub/scripts/mobile.ts prebuild --fixture` first");
  }
  // Public fixture values only, as prebuild --fixture uses; nothing is printed.
  const values = readRelayEnv();
  Object.assign(values, {
    SLUB_RELAY_URL: "https://relay.slub.cc",
    SLUB_CLERK_PUBLISHABLE_KEY: "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k",
    SLUB_CLERK_JWT_TEMPLATE: "slub-relay",
    SLUB_CLERK_CLI_OAUTH_CLIENT_ID: "fixture-client",
  });
  loadSlubPublicEnvironment(values);
  return mobile;
}

/**
 * One-shot release bundle, exactly as Xcode's "Bundle React Native code" phase runs it for a
 * Release iOS build (react-native-xcode.sh with Hermes): no dev server and no file watching. The
 * output can be fed to an xcodebuild run with SKIP_BUNDLING=1.
 */
async function embedBundle(mobile: string, logDir: string) {
  const out = NodePath.resolve(flag("--out") ?? NodePath.join(slub, "tmp/embed-bundle"));
  NodeFS.mkdirSync(NodePath.join(out, "assets"), { recursive: true });
  const node = (args: string[]) =>
    NodeChildProcess.execFileSync("node", args, { cwd: mobile, encoding: "utf8" }).trim().split("\n").pop()!;
  const entry = node(["-e", "require('expo/scripts/resolveAppEntry')", mobile, "ios", "absolute"]);
  const cli = node([
    "--print",
    "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })",
  ]);
  const reactNative = node(["--print", "require('path').dirname(require.resolve('react-native/package.json'))"]);
  const limitGb = Number(flag("--limit-gb") ?? "8");
  const logPath = NodePath.join(logDir, "embed-rss.log");
  console.log(`Release bundle under Node, watchdog at ${limitGb} GB, RSS log ${logPath}`);
  const started = Date.now();
  const code = await runWatched({
    command: "node",
    args: [
      cli,
      "export:embed",
      "--entry-file",
      entry,
      "--platform",
      "ios",
      "--dev",
      "false",
      "--reset-cache",
      "--bundle-output",
      NodePath.join(out, "main.jsbundle"),
      "--assets-dest",
      NodePath.join(out, "assets"),
      "--minify",
      "false",
      "--config-cmd",
      `'node' '${NodePath.join(reactNative, "cli.js")}' config`,
    ],
    cwd: mobile,
    env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096", EXPO_NO_DOTENV: "1" },
    limitBytes: limitGb * GB,
    logPath,
    intervalMs: 1000,
  });
  console.log(`Release bundle exited ${code} after ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exitCode = code;
}

export async function startMobileMetro() {
  const logDir = NodePath.join(slub, "tmp/metro");
  if (process.argv.includes("--watchdog-selftest")) {
    // A harmless stand-in that grows to ~200 MB; the 64 MB limit must kill it within a few ticks.
    const logPath = NodePath.join(logDir, "watchdog-selftest.log");
    const code = await runWatched({
      command: process.execPath,
      args: [
        "-e",
        "const keep=[];const t=setInterval(()=>{keep.push(Buffer.alloc(20*1024*1024,1));if(keep.length>=10)clearInterval(t)},200);setTimeout(()=>{},60000)",
      ],
      cwd: slub,
      env: process.env,
      limitBytes: 64 * 1024 ** 2,
      logPath,
      intervalMs: 500,
    });
    if (code !== 3) throw new Error(`Watchdog self-test failed: stand-in exited ${code}`);
    console.log(`Watchdog self-test passed: stand-in killed over the limit (${logPath})`);
    return;
  }
  if (!process.argv.includes("--allow-host-bundling")) {
    throw new Error(
      "Metro outgrew the 8 GB watchdog on this Mac in both dev-server and release-bundle modes (see apps/slub/AG_CONTEXT.md). Pass --allow-host-bundling only with an agreed plan.",
    );
  }
  const mobile = stagedMobile();
  if (process.argv.includes("--embed")) {
    await embedBundle(mobile, logDir);
    return;
  }
  const port = flag("--port") ?? "47238";
  const limitGb = Number(flag("--limit-gb") ?? "8");
  const args = [
    "node_modules/expo/bin/cli",
    "start",
    "--dev-client",
    "--localhost",
    "--port",
    port,
    "--max-workers",
    flag("--max-workers") ?? "2",
    ...(process.argv.includes("--clear") ? ["--clear"] : []),
  ];
  const logPath = NodePath.join(logDir, `metro-rss-${port}.log`);
  console.log(`Metro on ${port} under Node, watchdog at ${limitGb} GB, RSS log ${logPath}`);
  process.exitCode = await runWatched({
    command: "node",
    args,
    cwd: mobile,
    env: {
      ...process.env,
      CI: "1",
      NODE_OPTIONS: "--max-old-space-size=2048",
      EXPO_NO_TYPESCRIPT_SETUP: "1",
      EXPO_NO_DOTENV: "1",
      EXPO_NO_GIT_STATUS: "1",
    },
    limitBytes: limitGb * GB,
    logPath,
  });
}
