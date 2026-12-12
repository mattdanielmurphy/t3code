// @effect-diagnostics nodeBuiltinImport:off -- Smoke tests launch Electron outside the app runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

/** Isolate Slub and Chromium data without redirecting macOS Keychain Services. */
export function smokeEnvironment(t3Home: string): Record<string, string> {
  const parent = NodePath.dirname(t3Home);
  const env = {
    ...(process.env.PATH && { PATH: process.env.PATH }),
    ...(process.env.HOME && { HOME: process.env.HOME }),
    TMPDIR: parent,
    // Scratch rejects homes within Git worktrees.
    GIT_CEILING_DIRECTORIES: parent,
    T3CODE_HOME: t3Home,
    T3CODE_DISABLE_AUTO_UPDATE: "1",
  };
  // Check in the exact child environment before Electron can request a storage key.
  if (
    // oxlint-disable-next-line t3code/no-global-process-runtime -- The smoke runner probes its own Mac.
    process.platform === "darwin" &&
    (!env.HOME ||
      NodeChildProcess.spawnSync("/usr/bin/security", ["default-keychain"], {
        env,
        stdio: "ignore",
        timeout: 5_000,
      }).status !== 0)
  ) {
    throw new Error(
      "No default keychain for the smoke test. Keep the Mac login HOME and isolate Slub with T3CODE_HOME.",
    );
  }
  return env;
}
