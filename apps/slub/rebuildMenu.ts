// @effect-diagnostics nodeBuiltinImport:off -- Desktop-only launcher for the local checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type { ElectronDialog } from "../desktop/src/electron/ElectronDialog.ts";

function rebuildScript() {
  const home = NodeOS.homedir();
  let repo = NodePath.join(home, "projects/slub-code");
  try {
    const owner: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(home, ".slub/owner.json"), "utf8"),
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
  return NodePath.join(repo, "apps/slub/scripts/rebuild.sh");
}

export const rebuildFromMenu = Effect.fn("slub.rebuildFromMenu")(function* (
  dialog: Pick<ElectronDialog["Service"], "showMessageBox">,
) {
  const script = rebuildScript();
  if (!NodeFS.existsSync(script)) {
    yield* dialog.showMessageBox({
      type: "error",
      message: "Rebuild script not found",
      detail: script,
      buttons: ["OK"],
    });
    return;
  }
  const { response } = yield* dialog.showMessageBox({
    type: "question",
    message: "Rebuild and restart Slub Code?",
    detail:
      "Builds the latest code in the background (a few minutes), then quits and reopens. Running agents are interrupted at the restart.",
    buttons: ["Rebuild", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  yield* Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) => {
        const child = NodeChildProcess.spawn("/bin/zsh", [script], {
          detached: true,
          stdio: "ignore",
        });
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      }),
    catch: (cause) => ({ _tag: "RebuildLaunchError" as const, cause }),
  }).pipe(
    Effect.catch(() =>
      dialog.showMessageBox({
        type: "error",
        message: "Could not start the rebuild",
        detail: `Check ${script} and ~/.slub/rebuild.log.`,
        buttons: ["OK"],
      }),
    ),
  );
}, Effect.asVoid);
