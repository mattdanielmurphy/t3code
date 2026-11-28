// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import {
  DEFAULT_KEYBINDINGS,
  DEFAULT_RESOLVED_KEYBINDINGS,
  mergeWithDefaultKeybindings,
  compileResolvedKeybindingsConfig,
} from "@t3tools/shared/keybindings";
import { firstRunDestination, OPENROUTER_WHISPER } from "../firstRun";
import manifest from "../overrides.json" with { type: "json" };
import { applyEdits, type Override } from "../scripts/overlay";

import { repo } from "../scripts/paths";
import * as Schema from "effect/Schema";
const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);

it("swaps dictation/diff defaults and preserves both terminal splits", () => {
  expect(DEFAULT_KEYBINDINGS).toContainEqual({
    key: "mod+d",
    command: "composer.dictation",
    when: "!terminalFocus",
  });
  expect(DEFAULT_KEYBINDINGS).toContainEqual({
    key: "mod+shift+d",
    command: "diff.toggle",
    when: "!terminalFocus",
  });
  expect(DEFAULT_KEYBINDINGS).toContainEqual({
    key: "mod+d",
    command: "terminal.split",
    when: "terminalFocus",
  });
  expect(DEFAULT_KEYBINDINGS).toContainEqual({
    key: "mod+shift+d",
    command: "terminal.splitVertical",
    when: "terminalFocus",
  });
  expect(mergeWithDefaultKeybindings([])).toEqual(DEFAULT_RESOLVED_KEYBINDINGS);
  const custom = compileResolvedKeybindingsConfig([
    { key: "mod+alt+d", command: "composer.dictation" },
  ]);
  expect(
    mergeWithDefaultKeybindings(custom).filter((rule) => rule.command === "composer.dictation"),
  ).toEqual(custom);
});

it("defaults to Groq, then OpenRouter Whisper, then Apple Speech, with zero setup", () => {
  const environmentId = decodeEnvironmentId("slub-test");
  const keys = { groq: true, openai: true, xai: false, openrouter: true };
  expect(firstRunDestination({ appleAvailable: true, environmentId, keys })).toEqual({
    kind: "cloud",
    provider: "groq",
    environmentId,
  });
  expect(
    firstRunDestination({
      appleAvailable: true,
      environmentId,
      keys: { ...keys, groq: false },
      openRouterWhisperListed: true,
    }),
  ).toEqual({ kind: "cloud", provider: "openrouter", model: OPENROUTER_WHISPER, environmentId });
  expect(OPENROUTER_WHISPER).toBe("openai/whisper-large-v3-turbo");
  // An OpenRouter key whose catalog lacks the model, or no keys at all, means Apple Speech.
  expect(
    firstRunDestination({
      appleAvailable: true,
      environmentId,
      keys: { ...keys, groq: false },
      openRouterWhisperListed: false,
    }),
  ).toEqual({ kind: "device" });
  expect(
    firstRunDestination({
      appleAvailable: true,
      environmentId,
      keys: { groq: false, openai: false, xai: false, openrouter: false },
    }),
  ).toEqual({ kind: "device" });
  expect(firstRunDestination({ appleAvailable: true, environmentId: null })).toEqual({
    kind: "device",
  });
  expect(
    firstRunDestination({ appleAvailable: false, environmentId, keys: { ...keys, groq: true } }),
  ).toEqual({ kind: "cloud", provider: "groq", environmentId });
});

it("falls back to Apple Speech, then existing cloud keys, then an installed environment engine", () => {
  const environmentId = decodeEnvironmentId("slub-test");
  expect(
    firstRunDestination({ appleAvailable: true, environmentId, keys: { openai: true, xai: true } }),
  ).toEqual({ kind: "device" });
  expect(
    firstRunDestination({
      appleAvailable: false,
      environmentId,
      keys: { openai: true, xai: false },
    }),
  ).toEqual({ kind: "cloud", provider: "openai", environmentId });
  expect(
    firstRunDestination({
      appleAvailable: false,
      environmentId,
      keys: { openai: false, xai: true },
    }),
  ).toEqual({ kind: "cloud", provider: "xai", environmentId });
  expect(
    firstRunDestination({ appleAvailable: false, environmentId, environmentReady: true }),
  ).toEqual({ kind: "environment", environmentId });
  expect(firstRunDestination({ appleAvailable: false, environmentId: null })).toBeNull();
  expect(firstRunDestination({ appleAvailable: false, environmentId })).toBeNull();
});

it("builds the Apple helper from a staged copy that keeps profanity", () => {
  const entry = manifest.overrides.find(
    (item) => item.upstream === "native/apple-speech/AppleSpeechEngine.swift",
  )!;
  const source = NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8");
  expect(applyEdits(source, entry as Override)).toContain(
    "preset.transcriptionOptions.subtracting([.etiquetteReplacements])",
  );
});

it("every surgical override still applies exactly once to the pinned source", () => {
  for (const entry of manifest.overrides) {
    const source = NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8");
    expect(() => applyEdits(source, entry), entry.upstream).not.toThrow();
  }
});
