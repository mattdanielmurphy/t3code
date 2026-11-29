// @effect-diagnostics nodeBuiltinImport:off -- Tests write a temporary log directory.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import {
  REDACTED,
  diffSettings,
  formatDefaultValue,
  isSecretSettingKey,
  jsonEqual,
  redactSettingValue,
} from "../settingDefaults";
import { logServerSettingsChanges } from "../settingsChangeLog";

it("formats defaults readably", () => {
  expect(formatDefaultValue("x", true)).toBe("On");
  expect(formatDefaultValue("x", false)).toBe("Off");
  expect(formatDefaultValue("x", 12)).toBe("12");
  expect(formatDefaultValue("x", "askFirst")).toBe("Ask first");
  expect(formatDefaultValue("x", "light-mode")).toBe("Light mode");
  expect(formatDefaultValue("x", "")).toBe("Empty");
  expect(formatDefaultValue("x", [])).toBe("None");
  expect(formatDefaultValue("x", [1, 2])).toBe("1, 2");
  expect(formatDefaultValue("x", [{}, {}, {}, {}])).toBe("4 items");
  expect(formatDefaultValue("x", { a: 1, b: 2 })).toBe("2 settings");
  expect(formatDefaultValue("x", "A sentence with spaces")).toBe("“A sentence with spaces”");
  expect(formatDefaultValue("x", "y".repeat(80)).length).toBeLessThan(40);
  expect(
    formatDefaultValue("snoozePresets", [
      { kind: "after", minutes: 180 },
      { kind: "at", day: "tomorrow", time: "09:00" },
      { kind: "after", minutes: 10080 },
    ]),
  ).toBe("3 h, tomorrow 09:00, 7 d");
});

it("never shows or logs a credential", () => {
  expect(isSecretSettingKey("cloudSpeechCredentials")).toBe(true);
  expect(isSecretSettingKey("providerInstances")).toBe(true);
  expect(isSecretSettingKey("someApiKey")).toBe(true);
  expect(isSecretSettingKey("snoozePresets")).toBe(false);
  expect(redactSettingValue("providers", { a: 1 })).toBe(REDACTED);
  expect(formatDefaultValue("cloudSpeechCredentials", { key: "sk-123" })).toBe(REDACTED);
  expect(
    redactSettingValue("workspace", {
      name: "ok",
      apiKey: "sk-123",
      env: [{ value: "v", sensitive: true }],
    }),
  ).toEqual({ name: "ok", apiKey: REDACTED, env: [{ value: REDACTED, sensitive: true }] });
});

it("compares settings structurally", () => {
  expect(jsonEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
  expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
  expect(jsonEqual([1], [1, 2])).toBe(false);
  expect(jsonEqual(null, {})).toBe(false);
});

it("diffs only changed top-level settings and redacts credentials", () => {
  const changes = diffSettings(
    { a: 1, same: [1], providers: [{ apiKey: "x" }] },
    { a: 2, same: [1], providers: [{ apiKey: "y" }], added: true },
    "T",
  );
  expect(changes).toEqual([
    { at: "T", key: "a", from: 1, to: 2 },
    { at: "T", key: "providers", from: REDACTED, to: REDACTED },
    { at: "T", key: "added", from: undefined, to: true },
  ]);
});

it("appends change lines to settings-changes.jsonl and never throws", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slub-log-"));
  try {
    const logs = NodePath.join(dir, "logs");
    logServerSettingsChanges(logs, { a: 1, token: "secret" }, { a: 2, token: "other" });
    logServerSettingsChanges(logs, { a: 2 }, { a: 2 });
    const lines = NodeFS.readFileSync(NodePath.join(logs, "settings-changes.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ key: "a", from: 1, to: 2 });
    expect(lines[1]).toMatchObject({ key: "token", from: REDACTED, to: REDACTED });
    expect(JSON.stringify(lines)).not.toContain("secret");
    // A path that cannot be a directory must not throw.
    const file = NodePath.join(dir, "file");
    NodeFS.writeFileSync(file, "");
    expect(() =>
      logServerSettingsChanges(NodePath.join(file, "logs"), { a: 1 }, { a: 2 }),
    ).not.toThrow();
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});
