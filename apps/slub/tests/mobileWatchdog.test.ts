// @effect-diagnostics nodeBuiltinImport:off -- Exercises a local process watchdog with real child processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import {
  bundlerCommand,
  runWatched,
  sourceRevision,
  stageRevisionFile,
  staleStageMessage,
} from "../scripts/mobileMetro.ts";
import { slub } from "../scripts/paths.ts";

const MB = 1024 ** 2;
const logDir = NodePath.join(slub, "tmp/watchdog-test");
NodeFS.mkdirSync(logDir, { recursive: true });

// Holds `mb` of touched memory and stays alive; the trailing argument puts "metro" in its command line.
const holder = (mb: number, name: string) => [
  "-e",
  `const keep=[];for(let i=0;i<${mb / 10};i++)keep.push(Buffer.alloc(10*1024*1024,1));setInterval(()=>keep.length,1000)`,
  name,
];
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Started by the test, not by the watchdog: same bundler-looking name, outside its process tree,
// and on its own far over the limit.
const decoy = NodeChildProcess.spawn(process.execPath, holder(200, "metro-watchdog-decoy"), { stdio: "ignore" });
afterAll(() => {
  decoy.kill("SIGKILL");
});

describe("runWatched", () => {
  it("ignores a same-named process outside its tree and exits with its command", async () => {
    expect(bundlerCommand.test(`node -e ... metro-watchdog-decoy`)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(alive(decoy.pid!)).toBe(true);
    const code = await runWatched({
      command: process.execPath,
      args: ["-e", "setTimeout(()=>{},2500)", "metro-watchdog-small"],
      cwd: slub,
      env: process.env,
      limitBytes: 120 * MB,
      logPath: NodePath.join(logDir, "outside.log"),
      intervalMs: 250,
      match: bundlerCommand,
    });
    expect(code).toBe(0);
    expect(alive(decoy.pid!)).toBe(true);
  }, 20_000);

  it("kills its own over-limit bundler and leaves the same-named decoy running", async () => {
    // The watched command forks the hungry "metro" child, as xcodebuild forks the bundle script.
    // The child's name is joined at runtime so only the child's command line says "metro".
    const child = JSON.stringify([process.execPath, ...holder(160, "CHILD")]);
    const code = await runWatched({
      command: process.execPath,
      args: [
        "-e",
        `const [cmd,...args]=${child};args[args.length-1]="me"+"tro-watchdog-child";require("child_process").spawn(cmd,args,{stdio:"ignore"});setTimeout(()=>{},15000)`,
        "xcodebuild-watchdog-parent",
      ],
      cwd: slub,
      env: process.env,
      limitBytes: 120 * MB,
      logPath: NodePath.join(logDir, "inside.log"),
      intervalMs: 250,
      match: bundlerCommand,
    });
    expect(code).toBe(3);
    expect(NodeFS.readFileSync(NodePath.join(logDir, "inside.log"), "utf8")).toMatch(/LIMIT exceeded/);
    expect(alive(decoy.pid!)).toBe(true);
  }, 20_000);
});

describe("staleStageMessage", () => {
  it("accepts a stage made from the current sources and refuses an older or unstamped one", () => {
    const stage = NodeFS.mkdtempSync(NodePath.join(logDir, "stage-"));
    expect(staleStageMessage(stage)).toMatch(/made from unknown/);
    NodeFS.writeFileSync(NodePath.join(stage, stageRevisionFile), "0000000 old\n");
    expect(staleStageMessage(stage)).toMatch(/made from 0000000 old, but the sources are now/);
    NodeFS.writeFileSync(NodePath.join(stage, stageRevisionFile), `${sourceRevision()}\n`);
    expect(staleStageMessage(stage)).toBeNull();
  });
});
