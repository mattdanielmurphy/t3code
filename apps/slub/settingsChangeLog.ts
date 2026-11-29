// @effect-diagnostics nodeBuiltinImport:off -- Slub overlay code that appends to a log file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { diffSettings } from "./settingDefaults.ts";

export const SETTINGS_CHANGES_FILE = "settings-changes.jsonl";

/**
 * Appends one `{at, key, from, to}` line per changed server setting to
 * `<logsDir>/settings-changes.jsonl`. Credentials are logged as "<redacted>". Logging is best
 * effort: a failure here must never fail the settings write that triggered it.
 */
export function logServerSettingsChanges(logsDir: string, before: unknown, after: unknown): void {
  try {
    const changes = diffSettings(before, after);
    if (changes.length === 0) return;
    NodeFS.mkdirSync(logsDir, { recursive: true });
    NodeFS.appendFileSync(
      NodePath.join(logsDir, SETTINGS_CHANGES_FILE),
      changes.map((change) => `${JSON.stringify(change)}\n`).join(""),
    );
  } catch {
    // Best effort.
  }
}
