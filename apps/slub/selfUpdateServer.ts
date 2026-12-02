// @effect-diagnostics nodeBuiltinImport:off -- Local updater file and detached script boundary.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import { SelfUpdateError, type SelfUpdateStatus } from "./selfUpdateContract.ts";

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

export const installSelfUpdateEffect = (home: string) =>
  Effect.tryPromise({
    try: async () => {
      const state = readSelfUpdateStatus(home)?.state;
      if (state !== "waiting" && state !== "building")
        throw new Error("Slub Code has no update ready or being built.");
      // Only the local configured checkout can supply the script; RPC accepts no paths.
      const script = updaterScript(home);
      if (!NodeFS.existsSync(script)) throw new Error("Slub Code updater script is unavailable.");
      const log = NodeFS.openSync(NodePath.join(home, "self-update.log"), "a");
      try {
        await new Promise<void>((resolve, reject) => {
          const child = NodeChildProcess.spawn(
            "/bin/zsh",
            [script, "--home", home, "--install-now"],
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
