import { diffSettings, type SettingChange } from "./settingDefaults.ts";

export const CLIENT_CHANGE_LOG_KEY = "slub.settingsChanges.v1";
export const CLIENT_CHANGE_LOG_LIMIT = 200;

export interface ChangeLogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): ChangeLogStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The device's own change list, oldest first. */
export function readClientSettingsChanges(
  storage: ChangeLogStorage | undefined = defaultStorage(),
): ReadonlyArray<SettingChange> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(CLIENT_CHANGE_LOG_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<SettingChange>) : [];
  } catch {
    return [];
  }
}

/**
 * Appends one `{at, key, from, to}` entry per changed device setting, credentials redacted, and
 * keeps the newest 200. Device settings live in this browser, so the list does too.
 */
export function recordClientSettingsChanges(
  before: object,
  patch: object,
  options: { readonly storage?: ChangeLogStorage | undefined; readonly at?: string } = {},
): void {
  const storage = options.storage ?? defaultStorage();
  if (storage === undefined) return;
  try {
    const changes = diffSettings(before, { ...before, ...patch }, options.at);
    if (changes.length === 0) return;
    const next = [...readClientSettingsChanges(storage), ...changes].slice(
      -CLIENT_CHANGE_LOG_LIMIT,
    );
    storage.setItem(CLIENT_CHANGE_LOG_KEY, JSON.stringify(next));
  } catch {
    // A full or blocked store must never stop a setting from saving.
  }
}
