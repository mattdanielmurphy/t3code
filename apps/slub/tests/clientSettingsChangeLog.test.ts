import { expect, it } from "vite-plus/test";
import {
  CLIENT_CHANGE_LOG_LIMIT,
  readClientSettingsChanges,
  recordClientSettingsChanges,
  type ChangeLogStorage,
} from "../clientSettingsChangeLog";

function memory(): ChangeLogStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

it("records changed keys with their old and new values", () => {
  const storage = memory();
  recordClientSettingsChanges(
    { chatWidth: "narrow", wordWrap: true },
    { chatWidth: "wide", wordWrap: true },
    { storage, at: "t" },
  );
  expect(readClientSettingsChanges(storage)).toEqual([
    { at: "t", key: "chatWidth", from: "narrow", to: "wide" },
  ]);
});

it("redacts credentials and keeps only the newest entries", () => {
  const storage = memory();
  recordClientSettingsChanges(
    {},
    { cloudSpeechCredentials: { apiKey: "sk-1" } },
    { storage, at: "t" },
  );
  expect(JSON.stringify(readClientSettingsChanges(storage))).not.toContain("sk-1");
  for (let i = 0; i < CLIENT_CHANGE_LOG_LIMIT + 5; i++) {
    recordClientSettingsChanges({ n: i }, { n: i + 1 }, { storage, at: String(i) });
  }
  const log = readClientSettingsChanges(storage);
  expect(log).toHaveLength(CLIENT_CHANGE_LOG_LIMIT);
  expect(log.at(-1)?.to).toBe(CLIENT_CHANGE_LOG_LIMIT + 5);
});

it("never throws when storage is unavailable or full", () => {
  const full: ChangeLogStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  expect(() => recordClientSettingsChanges({ a: 1 }, { a: 2 }, { storage: full })).not.toThrow();
});
