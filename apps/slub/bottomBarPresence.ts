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

export type ContextReading = {
  readonly used?: number;
  readonly expected?: number;
  readonly usedTokens?: number;
  readonly maxTokens?: number;
  readonly compactTokens?: number;
};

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
  if (typeof input !== "object" || input === null) return null;
  const reading = input as Record<string, unknown>;
  const percent = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.round(Math.min(100, Math.max(0, value)))
      : undefined;
  const tokens = (value: unknown, minimum: number) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= minimum
      ? value
      : undefined;
  const used = percent(reading.used);
  const expected = percent(reading.expected);
  const usedTokens = tokens(reading.usedTokens, 0);
  const maxTokens = tokens(reading.maxTokens, 1);
  const compactTokens = tokens(reading.compactTokens, 1);
  if (used === undefined && usedTokens === undefined) return null;
  return {
    ...(used === undefined ? {} : { used }),
    ...(expected === undefined ? {} : { expected }),
    ...(usedTokens === undefined ? {} : { usedTokens }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
    ...(compactTokens === undefined ? {} : { compactTokens }),
  };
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
