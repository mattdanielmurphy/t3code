// @effect-diagnostics nodeBuiltinImport:off -- Local updater file and detached script boundary.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import {
  SelfUpdateError,
  type SelfUpdateStatus,
  type SelfUpdateCheck,
  type SelfUpdateFailure,
} from "./selfUpdateContract.ts";

const statusPath = (home: string) =>
  NodePath.join(NodePath.dirname(home), ".local/state/selfupdate/slub-code.json");
const MAX_TAIL_BYTES = 256 * 1024;
const MAX_EXCERPT_BYTES = 12 * 1024;

export function parseSelfUpdateLog(tail: string) {
  const lines = tail.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/);
  let start = 0;
  let commit: string | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const update = /\bupdating ([a-f0-9]{7,40})\b/i.exec(line);
    if (update || /\b(?:self-update run start|starting self-update|run-start)\b/i.test(line)) {
      start = index;
      commit = update?.[1] ?? null;
    }
  }
  const run = lines.slice(start).filter((line) => line.trim());
  const error =
    [...run]
      .reverse()
      .find((line) =>
        /error:|\bError\b|\bfailed\b|(?:exit|exited).*\b[1-9]\d*\b|non[- ]zero/i.test(line),
      ) ??
    run.at(-1) ??
    "The updater did not leave an error message.";
  const collapsed: string[] = [];
  let signatures = 0;
  const flush = () => {
    if (signatures) collapsed.push(`[${signatures} codesign replacing existing signature lines]`);
    signatures = 0;
  };
  for (const line of run) {
    if (line.includes("replacing existing signature")) signatures++;
    else {
      flush();
      collapsed.push(line);
    }
  }
  flush();
  let excerpt = collapsed.slice(-80).join("\n");
  while (Buffer.byteLength(excerpt) > MAX_EXCERPT_BYTES) {
    const newline = excerpt.indexOf("\n");
    excerpt =
      newline >= 0
        ? excerpt.slice(newline + 1)
        : [...excerpt].slice(-MAX_EXCERPT_BYTES / 4).join("");
  }
  return { commit, excerpt, error: error.slice(-2048) };
}

function readLogTail(path: string): string {
  let fd: number | undefined;
  try {
    fd = NodeFS.openSync(path, "r");
    const size = NodeFS.fstatSync(fd).size;
    const offset = Math.max(0, size - MAX_TAIL_BYTES);
    const buffer = Buffer.alloc(Math.min(size, MAX_TAIL_BYTES));
    const count = NodeFS.readSync(fd, buffer, 0, buffer.length, offset);
    const text = buffer.subarray(0, count).toString("utf8");
    return offset ? text.slice(text.indexOf("\n") + 1) : text;
  } catch {
    return "Update log is unavailable.";
  } finally {
    if (fd !== undefined) NodeFS.closeSync(fd);
  }
}

function readFixThread(home: string, since: number): SelfUpdateFailure["fixThread"] {
  try {
    const saved = JSON.parse(
      NodeFS.readFileSync(NodePath.join(home, "self-update/fix-thread.json"), "utf8"),
    );
    return saved.since === since &&
      typeof saved.threadId === "string" &&
      typeof saved.draftId === "string"
      ? { threadId: saved.threadId, draftId: saved.draftId }
      : null;
  } catch {
    return null;
  }
}

export function readSelfUpdateFailure(home: string): SelfUpdateFailure | null {
  if (readSelfUpdateStatus(home)?.state !== "failed") return null;
  const status = JSON.parse(NodeFS.readFileSync(statusPath(home), "utf8"));
  if (typeof status.since !== "number") return null;
  const logPath = NodePath.join(home, "self-update.log");
  return {
    message: typeof status.message === "string" ? status.message : "Slub Code update failed",
    since: status.since,
    logPath,
    repo: NodePath.resolve(updaterScript(home), "../../../.."),
    ...parseSelfUpdateLog(readLogTail(logPath)),
    fixThread: readFixThread(home, status.since),
  };
}

export function dismissSelfUpdateFailure(home: string, since: number): boolean {
  if (readSelfUpdateFailure(home)?.since !== since) return false;
  NodeFS.unlinkSync(statusPath(home));
  return true;
}

export function rememberSelfUpdateFixThread(
  home: string,
  input: { since: number; threadId: string; draftId: string },
) {
  if (readSelfUpdateFailure(home)?.since !== input.since)
    throw new Error("This update failure has changed.");
  const existing = readFixThread(home, input.since);
  if (existing) return existing;
  const directory = NodePath.join(home, "self-update");
  NodeFS.mkdirSync(directory, { recursive: true });
  const file = NodePath.join(directory, "fix-thread.json");
  const temporary = `${file}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temporary, JSON.stringify(input));
  NodeFS.renameSync(temporary, file);
  return { threadId: input.threadId, draftId: input.draftId };
}

const failureOperation = <A>(operation: () => A) =>
  Effect.try({
    try: operation,
    catch: () =>
      new SelfUpdateError({ message: "Could not read or save the Slub Code update failure." }),
  });
export const selfUpdateFailureEffect = (home: string) =>
  failureOperation(() => readSelfUpdateFailure(home));
export const dismissSelfUpdateFailureEffect = (home: string, input: { since: number }) =>
  failureOperation(() => dismissSelfUpdateFailure(home, input.since));
export const selfUpdateFixThreadEffect = (
  home: string,
  input: { since: number; threadId: string; draftId: string },
) => failureOperation(() => rememberSelfUpdateFixThread(home, input));

export function readSelfUpdateStatus(home: string): SelfUpdateStatus | null {
  try {
    const status = JSON.parse(
      NodeFS.readFileSync(
        NodePath.join(NodePath.dirname(home), ".local/state/selfupdate/slub-code.json"),
        "utf8",
      ),
    );
    if (
      status.id !== "ca.mattmurphy.slub" ||
      !["building", "waiting", "updating", "updated", "failed"].includes(status.state)
    )
      return null;
    return {
      state: status.state,
      ...(status.state === "waiting" && Number.isSafeInteger(status.since) && status.since > 0
        ? { readySince: status.since }
        : {}),
      ...(status.state === "waiting" &&
      ["work", "unknown", "foreground", "quit"].includes(status.reason)
        ? { waitReason: status.reason }
        : {}),
      logPath: NodePath.join(home, "self-update.log"),
      installQueued: NodeFS.existsSync(NodePath.join(home, "self-update/install-when-ready")),
    };
  } catch {
    return null;
  }
}

export const selfUpdateStatusEffect = (home: string) =>
  Effect.sync(() => readSelfUpdateStatus(home));

function updaterScript(home: string): string {
  let repo = NodePath.join(NodeOS.homedir(), "projects/slub-code");
  const ownerPath = NodePath.join(home, "owner.json");
  if (NodeFS.existsSync(ownerPath)) {
    const owner = JSON.parse(NodeFS.readFileSync(ownerPath, "utf8"));
    if (typeof owner.repo !== "string" || !NodePath.isAbsolute(owner.repo))
      throw new Error("Slub Code updater checkout is unavailable.");
    repo = owner.repo;
  }
  return NodePath.join(repo, "apps/slub/scripts/self-update.sh");
}

/** The local channel needs either an owner profile or evidence of a local updater tick. */
export function hasLocalUpdater(home: string): boolean {
  const configured = NodeFS.existsSync(NodePath.join(home, "owner.json"));
  const hasRun =
    NodeFS.existsSync(NodePath.join(home, "self-update.lock")) &&
    readSelfUpdateStatus(home) !== null;
  if (!configured && !hasRun) return false;
  try {
    return NodeFS.existsSync(updaterScript(home));
  } catch {
    return false;
  }
}

export const checkSelfUpdateEffect = (home: string, app: string) =>
  Effect.promise(async (): Promise<SelfUpdateCheck> => {
    try {
      const result = await new Promise<string>((resolve, reject) => {
        NodeChildProcess.execFile(
          "/bin/zsh",
          [updaterScript(home), "--home", home, "--app", app, "--check"],
          { timeout: 5000 },
          (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
        );
      });
      if (result === "current" || result === "ready" || result === "available") return result;
    } catch {
      // An unreadable checkout or an older updater cannot establish the current version.
    }
    return "failed";
  });

export const installSelfUpdateEffect = (home: string, idleOnly = false) =>
  Effect.tryPromise({
    try: async () => {
      const state = readSelfUpdateStatus(home)?.state;
      if (state !== "waiting" && (idleOnly || state !== "building"))
        throw new Error("Slub Code has no update ready or being built.");
      // Only the local configured checkout can supply the script; RPC accepts no paths.
      const script = updaterScript(home);
      if (!NodeFS.existsSync(script)) throw new Error("Slub Code updater script is unavailable.");
      const log = NodeFS.openSync(NodePath.join(home, "self-update.log"), "a");
      try {
        await new Promise<void>((resolve, reject) => {
          const child = NodeChildProcess.spawn(
            "/bin/zsh",
            [script, "--home", home, idleOnly ? "--install-if-idle" : "--install-now"],
            {
              detached: true,
              env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
              stdio: ["ignore", log, log],
            },
          );
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
      } finally {
        NodeFS.closeSync(log);
      }
      return true;
    },
    catch: () =>
      new SelfUpdateError({
        message: "Could not restart Slub Code to update. Check the Slub Code self-update log.",
      }),
  });
