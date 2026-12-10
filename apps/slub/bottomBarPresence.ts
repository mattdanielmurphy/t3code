// @effect-diagnostics nodeBuiltinImport:off -- Local macOS desktop presence lease.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const BOTTOM_BAR_CHANNEL = "slub:bottom-bar-present";
export const BOTTOM_BAR_LEASE_MS = 12_000;
const HEARTBEAT = NodePath.join(NodeOS.homedir(), ".hammerspoon", "bottom-bar.heartbeat");

export async function bottomBarPresent(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- This lease is checked in Electron main, outside the Effect runtime.
  platform = process.platform,
  heartbeat = HEARTBEAT,
  now = Date.now(),
): Promise<boolean> {
  if (platform !== "darwin") return false;
  try {
    const { mtimeMs } = await NodeFSP.stat(heartbeat);
    const age = now - Math.floor(mtimeMs);
    return age >= 0 && age < BOTTOM_BAR_LEASE_MS;
  } catch {
    return false;
  }
}

export const BOTTOM_BAR_CONTEXT_CHANNEL = "slub:bottom-bar-context";

type ContextReading = { readonly used: number; readonly expected?: number };

export async function bottomBarAcceptsContext(
  platform?: NodeJS.Platform,
  heartbeat = HEARTBEAT,
  now?: number,
): Promise<boolean> {
  if (!(await bottomBarPresent(platform, heartbeat, now))) return false;
  try {
    return (await NodeFSP.readFile(heartbeat, "utf8")).split("\n")[1] === "context";
  } catch {
    return false;
  }
}

export function parseBottomBarContext(input: unknown): ContextReading | null {
  if (typeof input !== "object" || input === null || !("used" in input)) return null;
  const percent = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.round(Math.min(100, Math.max(0, value)))
      : undefined;
  const used = percent(input.used);
  if (used === undefined) return null;
  const expected = "expected" in input ? percent(input.expected) : undefined;
  return { used, ...(expected !== undefined ? { expected } : {}) };
}

let contextWrite = Promise.resolve(false);

export function writeBottomBarContext(input: unknown): Promise<boolean> {
  const value = parseBottomBarContext(input);
  contextWrite = contextWrite.then(async () => {
    if (!(await bottomBarAcceptsContext())) return false;
    const directory = NodePath.join(NodeOS.homedir(), ".hammerspoon", "state");
    const path = NodePath.join(directory, "slub-context.json");
    try {
      await NodeFSP.mkdir(directory, { recursive: true });
      await NodeFSP.writeFile(path + ".new", JSON.stringify(value), { mode: 0o600 });
      await NodeFSP.rename(path + ".new", path);
      return true;
    } catch {
      return false;
    }
  });
  return contextWrite;
}
