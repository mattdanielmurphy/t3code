// @effect-diagnostics nodeBuiltinImport:off -- Local dev-server launcher; runs outside an Effect runtime.
// Runs Metro for the staged iOS build (dev server, or a one-shot release bundle) under Node with a
// memory watchdog. Why: on 2026-12-11 Metro on the stage grew past 8 GB (Bun ~30 GB). Cause: the
// stage lives in git-ignored apps/slub/tmp/, where Tailwind's oxide scanner (uniwind) walked every
// pnpm symlink under node_modules; stageUpstream now gives the stage its own git root. Then 11
// in-process transform workers alone passed 6 GB; overrides.json caps Metro at 2. The release bundle
// now peaks near 2.2 GB. The dev server is untested since, so it still needs --allow-host-bundling.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { createHash } from "node:crypto";
import { loadSlubPublicEnvironment, readRelayEnv } from "./relayEnv.ts";
import { slub } from "./paths.ts";

const GB = 1024 ** 3;

/**
 * Pid of root plus every descendant, from one `ps` snapshot, with the summed resident memory. With
 * `match`, only descendants whose command line matches count toward `rssBytes` and `largest`; `pids`
 * is still the whole tree, so a kill takes everything this watchdog started and nothing else.
 */
export function sampleProcessTree(
  root: number,
  match?: RegExp,
): {
  pids: number[];
  rssBytes: number;
  largest?: { pid: number; rssBytes: number };
} {
  const listing = NodeChildProcess.execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const children = new Map<number, number[]>();
  const rss = new Map<number, number>();
  const commands = new Map<number, string>();
  for (const line of listing.split("\n")) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s?(.*)$/.exec(line);
    if (!row) continue;
    const [pid, ppid, kb] = [Number(row[1]), Number(row[2]), Number(row[3])];
    rss.set(pid, kb * 1024);
    commands.set(pid, row[4] ?? "");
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
  const counted = match ? pids.filter((pid) => match.test(commands.get(pid) ?? "")) : pids;
  if (counted.length === 0) return { pids, rssBytes: 0 };
  const largestPid = counted.reduce((best, pid) => ((rss.get(pid) ?? 0) > (rss.get(best) ?? 0) ? pid : best));
  return {
    pids,
    rssBytes: counted.reduce((sum, pid) => sum + (rss.get(pid) ?? 0), 0),
    largest: { pid: largestPid, rssBytes: rss.get(largestPid) ?? 0 },
  };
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
 *
 * It only ever sees and kills `command` and its descendants, and stops when `command` exits. Never
 * pick processes by name (`pkill -f`, `killall`): on 2026-12-11 a name-matching watchdog killed
 * another session's App Store archive, whose xcodebuild and Metro had the same command lines.
 */
export function runWatched(options: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  limitBytes: number;
  logPath: string;
  intervalMs?: number;
  /** Count only descendants whose command line matches (for example the bundler inside xcodebuild). */
  match?: RegExp;
  /** Copies the child's stdout/stderr here with a timestamp per line (still echoed). */
  outputLogPath?: string;
  /** Called after each tick; must not block (spawn anything slow detached). */
  onSample?: (sample: ReturnType<typeof sampleProcessTree>, log: (line: string) => void) => void;
}): Promise<number> {
  NodeFS.mkdirSync(NodePath.dirname(options.logPath), { recursive: true });
  const child = NodeChildProcess.spawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: options.outputLogPath ? ["ignore", "pipe", "pipe"] : "inherit",
    detached: true,
  });
  if (options.outputLogPath) {
    const outputLog = options.outputLogPath;
    for (const [stream, echo] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ] as const) {
      let pending = "";
      stream?.on("data", (chunk: Buffer) => {
        echo.write(chunk);
        const lines = (pending + chunk.toString("utf8")).split(/\r?\n|\r/);
        pending = lines.pop() ?? "";
        const stamp = new Date().toISOString();
        if (lines.length > 0) NodeFS.appendFileSync(outputLog, lines.map((line) => `${stamp} ${line}\n`).join(""));
      });
    }
  }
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
    const sample = sampleProcessTree(root, options.match);
    if (sample.pids.length > 0) known = sample.pids;
    peak = Math.max(peak, sample.rssBytes);
    log(
      `rss ${(sample.rssBytes / GB).toFixed(3)} GB peak ${(peak / GB).toFixed(3)} GB procs ${sample.pids.length}` +
        (sample.largest ? ` largest ${sample.largest.pid} ${(sample.largest.rssBytes / GB).toFixed(3)} GB` : ""),
    );
    if (sample.rssBytes > options.limitBytes) {
      fired = true;
      log(`LIMIT exceeded; SIGKILL ${known.length} processes`);
      console.error(
        `\nWatchdog: process tree used ${(sample.rssBytes / GB).toFixed(2)} GB, over the ${(options.limitBytes / GB).toFixed(2)} GB limit. Killed it. Log: ${options.logPath}`,
      );
      cleanup();
      return;
    }
    options.onSample?.(sample, log);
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
  const diagnose = process.argv.includes("--diagnose");
  const reportDir = NodePath.join(logDir, "reports");
  if (diagnose) NodeFS.mkdirSync(reportDir, { recursive: true });
  const captured = new Set<number>();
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
    env: {
      ...process.env,
      NODE_OPTIONS: [
        "--max-old-space-size=4096",
        ...(diagnose ? ["--report-on-signal", "--report-signal=SIGUSR2", `--report-directory=${reportDir}`] : []),
      ].join(" "),
      EXPO_NO_DOTENV: "1",
      ...(diagnose ? { DEBUG: "expo:metro*,expo:export*,expo:start*,uniwind*,Metro:*" } : {}),
    },
    limitBytes: limitGb * GB,
    logPath,
    intervalMs: 1000,
    ...(diagnose ? { outputLogPath: NodePath.join(logDir, "embed-output.log"), onSample: captureAt } : {}),
  });
  function captureAt(sample: ReturnType<typeof sampleProcessTree>, log: (line: string) => void) {
    // At each threshold, snapshot the biggest process without blocking the watchdog: native stacks
    // (sample), a memory-region summary (vmmap, abandoned after 2 s) and Node's own report (JS stack,
    // heap and external memory) via SIGUSR2.
    for (const gb of [2, 4, 5]) {
      if (captured.has(gb) || sample.rssBytes < gb * GB || !sample.largest) continue;
      captured.add(gb);
      const pid = sample.largest.pid;
      log(`capture at ${gb} GB from pid ${pid}`);
      const sampleFile = NodePath.join(logDir, `sample-${gb}gb.txt`);
      NodeChildProcess.spawn("sample", [String(pid), "2", "-file", sampleFile], { stdio: "ignore", detached: true }).unref();
      const vmmap = NodeChildProcess.spawn("vmmap", ["--summary", String(pid)], { detached: true });
      const out = NodeFS.createWriteStream(NodePath.join(logDir, `vmmap-${gb}gb.txt`));
      vmmap.stdout.pipe(out);
      const timer = setTimeout(() => {
        vmmap.kill("SIGKILL");
        log(`vmmap at ${gb} GB took over 2 s; abandoned`);
      }, 2000);
      vmmap.on("exit", () => clearTimeout(timer));
      try {
        process.kill(pid, "SIGUSR2");
      } catch {
        // Gone already.
      }
    }
  }
  console.log(`Release bundle exited ${code} after ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exitCode = code;
}

/**
 * Which sources a stage was made from: the commit plus a hash of uncommitted tracked changes.
 * Prebuild writes it into the stage; the simulator build refuses a stage that no longer matches,
 * since it compiles the stage as-is and would otherwise ship stale code without a word.
 */
export function sourceRevision(): string {
  const git = (args: string[]) =>
    NodeChildProcess.execFileSync("git", args, { cwd: slub, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const head = git(["rev-parse", "HEAD"]).trim();
  const diff = git(["diff", "HEAD", "--", "../.."]);
  return diff ? `${head}+${createHash("sha256").update(diff).digest("hex").slice(0, 12)}` : head;
}

export const stageRevisionFile = ".slub-source-revision";

export function staleStageMessage(mobile: string): string | null {
  const stampPath = NodePath.join(mobile, stageRevisionFile);
  const staged = NodeFS.existsSync(stampPath) ? NodeFS.readFileSync(stampPath, "utf8").trim() : "unknown";
  const current = sourceRevision();
  return staged === current
    ? null
    : `The staged app was made from ${staged}, but the sources are now ${current}. ` +
        "Run `bun apps/slub/scripts/mobile.ts prebuild --fixture` first (then re-apply any test-only stage patches), " +
        "or pass --allow-stale-stage.";
}

/** Other sessions' SlubCode xcodebuild runs (archives in the main checkout, other worktrees). */
export function otherSlubXcodebuilds(): string[] {
  const listing = NodeChildProcess.execFileSync("ps", ["-A", "-o", "pid=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing
    .split("\n")
    .filter((line) => /\bxcodebuild\b.*SlubCode\.xcworkspace/.test(line))
    .map((line) => line.trim());
}

/**
 * Release build of the staged app for one simulator, with the "Bundle React Native code" phase under
 * the memory watchdog. Only the bundler processes inside this xcodebuild's tree count toward the
 * limit (Swift and C++ compiles are left alone); past it, this xcodebuild's whole tree is killed.
 * Signed ad hoc so the simulator gets its entitlements (keychain) without a team.
 */
async function buildSimulator(mobile: string, logDir: string) {
  const udid = flag("--udid");
  if (!udid) throw new Error("Pass --udid <simulator id>");
  const stale = staleStageMessage(mobile);
  if (stale && !process.argv.includes("--allow-stale-stage")) throw new Error(stale);
  const others = otherSlubXcodebuilds();
  if (others.length > 0 && !process.argv.includes("--allow-concurrent")) {
    throw new Error(
      `Another SlubCode xcodebuild is running; wait for it (two bundles at once can exhaust memory):\n${others.join("\n")}`,
    );
  }
  const ios = NodePath.join(mobile, "ios");
  if (!NodeFS.existsSync(NodePath.join(ios, "Pods"))) {
    const pods = NodeChildProcess.spawnSync("pod", ["install"], { cwd: ios, stdio: "inherit" });
    if (pods.status !== 0) throw new Error("pod install failed");
  }
  const derivedData = NodePath.resolve(flag("--derived-data") ?? NodePath.join(slub, "tmp/simulator-build/DerivedData"));
  const limitGb = Number(flag("--limit-gb") ?? "6");
  const logPath = NodePath.join(logDir, "simulator-build-rss.log");
  console.log(`Release simulator build, bundler watchdog at ${limitGb} GB, RSS log ${logPath}`);
  process.exitCode = await runWatched({
    command: "xcodebuild",
    args: [
      "-workspace", "SlubCode.xcworkspace", "-scheme", "SlubCode", "-configuration", "Release",
      "-sdk", "iphonesimulator", "-destination", `id=${udid}`, "-derivedDataPath", derivedData,
      "-jobs", flag("--jobs") ?? "5",
      "CODE_SIGNING_ALLOWED=YES", "CODE_SIGN_IDENTITY=-", "CODE_SIGN_STYLE=Manual",
      "DEVELOPMENT_TEAM=", "PROVISIONING_PROFILE_SPECIFIER=",
      `PRODUCT_BUNDLE_IDENTIFIER=${flag("--bundle-id") ?? "ca.mattmurphy.slub.code.simulator"}`,
    ],
    cwd: ios,
    env: {
      ...process.env,
      // Xcode's tooling breaks on Homebrew rsync 3.x; it needs the system one.
      PATH: `/usr/bin:${process.env.PATH ?? ""}`,
      SLUB_IOS_BUILD_NUMBER: process.env.SLUB_IOS_BUILD_NUMBER || "1",
      EXPO_NO_GIT_STATUS: "1",
      EXPO_NO_DOTENV: "1",
    },
    limitBytes: limitGb * GB,
    logPath,
    intervalMs: 1000,
    match: bundlerCommand,
    outputLogPath: NodePath.join(logDir, "simulator-build.log"),
  });
  console.log(`App: ${NodePath.join(derivedData, "Build/Products/Release-iphonesimulator/SlubCode.app")}`);
}

/** Bundler processes inside an xcodebuild tree: the RN bundle script, export:embed and Metro. */
export const bundlerCommand = /export:embed|react-native-xcode|metro/;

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
  const mobile = stagedMobile();
  if (process.argv.includes("--simulator")) {
    await buildSimulator(mobile, logDir);
    return;
  }
  if (process.argv.includes("--embed")) {
    await embedBundle(mobile, logDir);
    return;
  }
  if (!process.argv.includes("--allow-host-bundling")) {
    throw new Error(
      "The Metro dev server has not been re-run on this Mac since the memory fix (see apps/slub/AG_CONTEXT.md). Pass --allow-host-bundling only with an agreed plan.",
    );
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
