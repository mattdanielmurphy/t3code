// @effect-diagnostics nodeBuiltinImport:off -- Local macOS desktop presence lease.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const BOTTOM_BAR_CHANNEL = "slub:bottom-bar-present";
export const BOTTOM_BAR_LEASE_MS = 12_000;

export async function bottomBarPresent(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- This lease is checked in Electron main, outside the Effect runtime.
  platform = process.platform,
  heartbeat = NodePath.join(NodeOS.homedir(), ".hammerspoon/bottom-bar.heartbeat"),
  now = Date.now(),
): Promise<boolean> {
  if (platform !== "darwin") return false;
  try {
    const { mtimeMs } = await NodeFSP.stat(heartbeat);
    return mtimeMs <= now && now - mtimeMs < BOTTOM_BAR_LEASE_MS;
  } catch {
    return false;
  }
}
