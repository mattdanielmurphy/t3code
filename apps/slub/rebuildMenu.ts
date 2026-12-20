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

/** The Slub Code checkout this app updates from: owner.json's repo, else ~/projects/slub-code. */
function slubRepo(dataHome: string) {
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
  return repo;
}

function updateScript(dataHome: string) {
  return NodePath.join(slubRepo(dataHome), "apps/slub/scripts/self-update.sh");
}

function launchDetached(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** Release installer on Macs without a checkout (scripts/update.sh --setup). */
const releaseUpdater = NodePath.join(NodeOS.homedir(), ".slub/bin/slub-update");

/** Owner-only menu items (TestFlight, Send Mac Build) need the checkout's build scripts. */
export function canPublishBuilds() {
  return NodeFS.existsSync(NodePath.join(slubRepo(dataDir()), "apps/slub/scripts/share-mac.sh"));
}

/** Installs the newest prebuilt update as soon as it exists; the updater builds it first if needed. */
export const updateNowFromMenu = Effect.fn("slub.updateNowFromMenu")(function* (
  dialog: Pick<ElectronDialog["Service"], "showMessageBox">,
) {
  const home = dataDir();
  const script = updateScript(home);
  if (!NodeFS.existsSync(script) && NodeFS.existsSync(releaseUpdater)) {
    // A release install closes the app immediately. Owner builds wait for idle.
    const choice = yield* dialog.showMessageBox({
      type: "warning",
      message: "Restart Slub Code to install the update?",
      detail:
        "This interrupts any agents running on this Mac. Resuming may use more quota or cost extra if agents read the same files again.",
      buttons: ["Keep Running", "Restart"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice.response !== 1) return;
    yield* Effect.tryPromise({
      try: () => launchDetached("/bin/zsh", [releaseUpdater]),
      catch: (cause) => ({ _tag: "UpdateLaunchError" as const, cause }),
    }).pipe(
      Effect.catch(() =>
        dialog.showMessageBox({
          type: "error",
          message: "Could not start the update",
          detail: `Check ${releaseUpdater} and ${NodePath.join(home, "update.log")}.`,
          buttons: ["OK"],
        }),
      ),
    );
    return;
  }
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
    try: () => launchDetached("/bin/zsh", [script, "--home", home, "--install-now"]),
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

/**
 * Builds the checkout's iPhone app and uploads it to TestFlight in the background. The Internal
 * group (you and Tyler) gets every build automatically once Apple has processed it.
 */
export const sendToTestFlightFromMenu = Effect.fn("slub.sendToTestFlightFromMenu")(function* (
  dialog: Pick<ElectronDialog["Service"], "showMessageBox">,
) {
  const home = dataDir();
  const repo = slubRepo(home);
  const script = NodePath.join(repo, "apps/slub/scripts/testflight.sh");
  const log = NodePath.join(home, "testflight.log");
  if (!NodeFS.existsSync(script)) {
    yield* dialog.showMessageBox({
      type: "error",
      message: "TestFlight script not found",
      detail: script,
      buttons: ["OK"],
    });
    return;
  }
  const choice = yield* dialog.showMessageBox({
    type: "question",
    message: "Send the current iPhone build to TestFlight?",
    detail:
      `Builds Slub Code for iPhone from ${repo} and uploads it to TestFlight. ` +
      "It runs in the background for about 15 minutes; a notification says when it is uploaded. " +
      "You and Tyler get it in TestFlight once Apple finishes processing it." +
      `\n\nLog: ${log}`,
    buttons: ["Send to TestFlight", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  yield* Effect.tryPromise({
    try: () => launchDetached("/bin/zsh", [script, "--home", home]),
    catch: (cause) => ({ _tag: "TestFlightLaunchError" as const, cause }),
  }).pipe(
    Effect.catch(() =>
      dialog.showMessageBox({
        type: "error",
        message: "Could not start the TestFlight upload",
        detail: `Check ${script} and ${log}.`,
        buttons: ["OK"],
      }),
    ),
  );
}, Effect.asVoid);

/**
 * Builds the slub branch as a notarized Mac app and publishes it as a GitHub release, which Tyler's
 * hourly updater installs. Runs in the background; a notification says when it is published.
 */
export const shareMacBuildFromMenu = Effect.fn("slub.shareMacBuildFromMenu")(function* (
  dialog: Pick<ElectronDialog["Service"], "showMessageBox">,
) {
  const home = dataDir();
  const repo = slubRepo(home);
  const script = NodePath.join(repo, "apps/slub/scripts/share-mac.sh");
  const log = NodePath.join(home, "share-mac.log");
  if (!NodeFS.existsSync(script)) {
    yield* dialog.showMessageBox({
      type: "error",
      message: "Send Mac Build script not found",
      detail: script,
      buttons: ["OK"],
    });
    return;
  }
  const choice = yield* dialog.showMessageBox({
    type: "question",
    message: "Send the current Mac build to Tyler?",
    detail:
      "Builds the latest commit on the slub branch, notarizes it with Apple and publishes it as a " +
      "Slub Code release. It runs in the background for about 15 minutes; a notification says when " +
      "it is published. Tyler's Mac installs it within the hour, once Slub Code is idle there." +
      `\n\nLog: ${log}`,
    buttons: ["Send to Tyler", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  yield* Effect.tryPromise({
    try: () => launchDetached("/bin/zsh", [script, "--home", home]),
    catch: (cause) => ({ _tag: "ShareMacLaunchError" as const, cause }),
  }).pipe(
    Effect.catch(() =>
      dialog.showMessageBox({
        type: "error",
        message: "Could not start the Mac build",
        detail: `Check ${script} and ${log}.`,
        buttons: ["OK"],
      }),
    ),
  );
}, Effect.asVoid);
