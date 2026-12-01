// @effect-diagnostics nodeBuiltinImport:off -- Desktop-only launcher for the local checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type { ElectronDialog } from "../desktop/src/electron/ElectronDialog.ts";

/** The data folder of the running app: `T3CODE_HOME` when it is not the default `~/.slub`. */
function dataDir() {
  const custom = process.env.T3CODE_HOME;
  return custom && NodePath.isAbsolute(custom)
    ? NodePath.resolve(custom)
    : NodePath.join(NodeOS.homedir(), ".slub");
}

function updateScript(dataHome: string) {
  let repo = NodePath.join(NodeOS.homedir(), "projects/slub-code");
  try {
    const owner: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(dataHome, "owner.json"), "utf8"),
    );
    if (
      typeof owner === "object" &&
      owner !== null &&
      "repo" in owner &&
      typeof owner.repo === "string" &&
      NodePath.isAbsolute(owner.repo) &&
      NodeFS.existsSync(NodePath.join(owner.repo, "apps/slub/defaults.json"))
    )
      repo = owner.repo;
  } catch {
    // The owner marker is optional on machines using the conventional checkout path.
  }
  return NodePath.join(repo, "apps/slub/scripts/self-update.sh");
}

/** Installs the newest prebuilt update as soon as it exists; the updater builds it first if needed. */
export const updateNowFromMenu = Effect.fn("slub.updateNowFromMenu")(function* (
  dialog: Pick<ElectronDialog["Service"], "showMessageBox">,
) {
  const home = dataDir();
  const script = updateScript(home);
  if (!NodeFS.existsSync(script)) {
    yield* dialog.showMessageBox({
      type: "error",
      message: "Update script not found",
      detail: script,
      buttons: ["OK"],
    });
    return;
  }
  yield* Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) => {
        const child = NodeChildProcess.spawn(
          "/bin/zsh",
          [script, "--home", home, "--install-now"],
          {
            detached: true,
            stdio: "ignore",
          },
        );
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      }),
    catch: (cause) => ({ _tag: "UpdateLaunchError" as const, cause }),
  }).pipe(
    Effect.catch(() =>
      dialog.showMessageBox({
        type: "error",
        message: "Could not start the update",
        detail: `Check ${script} and ${NodePath.join(home, "self-update.log")}.`,
        buttons: ["OK"],
      }),
    ),
  );
}, Effect.asVoid);
