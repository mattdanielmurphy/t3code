// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import shared from "../defaults.json" with { type: "json" };
import {
  THREAD_DETAILS_ITEMS,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
} from "../../web/src/components/chat/threadDetailsItems";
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

const decodeClient = Schema.decodeUnknownSync(ClientSettingsSchema);
const promoted = {
  notificationMode: shared.notificationMode,
  htmlPreviewWidth: shared.htmlPreviewWidth,
  threadDetailsItems: shared.threadDetailsItems,
};

it("ships the owner's promoted defaults on first run and when older settings omit the fields", () => {
  expect(DEFAULT_CLIENT_SETTINGS).toMatchObject(promoted);
  expect(decodeClient({ wordWrap: false })).toMatchObject({ ...promoted, wordWrap: false });
});

it("keeps saved choices even when indistinguishable from the previous release's defaults", () => {
  const old = {
    notificationMode: "off",
    htmlPreviewWidth: "chat",
    threadDetailsItems: { usage: false, branch: true, future: false },
  };
  const upgraded = decodeClient(old);
  expect(upgraded).toMatchObject(old);
  expect(resolveThreadDetailsVisibility(upgraded)).toMatchObject({
    ...shared.threadDetailsItems,
    usage: false,
    branch: true,
  });
  expect(decodeClient({ notificationMode: "sound", htmlPreviewWidth: "wide" })).toMatchObject({
    notificationMode: "sound",
    htmlPreviewWidth: "wide",
  });
});

it("uses the promoted baseline for sparse visibility overrides and later edits", () => {
  const old = decodeClient({ threadDetailsItems: {} });
  expect(resolveThreadDetailsVisibility(old)).toMatchObject(shared.threadDetailsItems);
  const branch = THREAD_DETAILS_ITEMS.find((item) => item.id === "branch")!;
  const shown = setThreadDetailsItem(old, branch, true);
  expect(shown).toEqual({ branch: true });
  expect(setThreadDetailsItem({ ...old, threadDetailsItems: shown }, branch, false)).toEqual({});
});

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
  const paths = manifest.overrides.map((entry) => entry.upstream);
  expect(new Set(paths).size).toBe(paths.length);
  for (const entry of manifest.overrides) {
    const source = NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8");
    expect(() => applyEdits(source, entry), entry.upstream).not.toThrow();
  }
});

it("adds the dictation warnings and Settlements copy to every locale without changing existing translations", () => {
  const ids = [
    // The existing thinking-effort controls also label their scope and default.
    "14558fb58bb489af",
    "14e2790213a9d85c",
    "21eb7a3362e62e8d",
    "28d6b43aef67a70a",
    "2be025f251690abb",
    "4dc078478b7d74be",
    "5775325eee4b6930",
    "74f4721579ecd069",
    "c96238bb2f757df0",
    "f7d20782e2767848",
    "6e4c31ff9afbd439",
    "10d0e3d2664fdabd",
    "2d89a111606441c9",
    "9a512234fda8ccc6",
    "9d992cedd9897cee",
    // Dictation backlog warnings.
    "966de4ab5b265f73",
    "afaa52a782a04417",
    "92176771de05a353",
    "498edf5047c025d2",
    // Settlements.
    "333ca2faa4e935a3",
    "de570747e1e7cdfa",
    "d3d206fd083f7aa4",
    "15b6a43a4e22cae9",
    "f3439d1621a2cd1a",
    "22d86168569bb964",
    "83be7b76863cadb1",
    "0c0761b14de67cd1",
    "8f9c27e04115b56c",
    // Fresh session from a summary (web). "b87d7b05e88320ea" is also the mobile divider label.
    "a6d26c39f42c7e00",
    "3a672568f2d0fa05",
    "22bda2064e375ed7",
    "56ed6094062a029c",
    "f4297f7b27ab6b92",
    "8e8c07b645fb2482",
    "d5161033ace44d3e",
    "b87d7b05e88320ea",
    "587d58ac31d2211e",
    "fb35048d6efa39af",
    "3c0d93515a80a395",
    // Durable voice recording recovery.
    "ba66d22c2646c308",
    "ac1a3f94891b603c",
    "fb743920d901975e",
    "f54f7052ff673cb9",
    "05464bd50e3b2039",
    "4ff0aa48acc16c75",
    "4dcff4e83cae49f0",
    "063bcdf157b3a351",
    "a4dde93e9ce17382",
    "b26b743e28a69b75",
    "7f13215ce3a6acf6",
    "fb89c2ea2bea2af7",
    "db52038693d15112",
    "f4495a783c3c7d79",
    "50520cc191185a66",
    "82e5d5c72c8ba311",
    "d9daf545560831b4",
    "6f7a1d41476ee640",
    "bab458906dd0ae45",
    "edbffbe101909c2d",
    "104086575387dd96",
    // Thinking level: Auto preview, message label and lock menu.
    "6f868c6291fb429f",
    "4b31ba2c57b7f5ee",
    "febf74bded3beeac",
    "4e3fef93cd28dacd",
    "f97b9f0eeb36f891",
    "85e4d6d263d6e132",
    "d41912827141ce0e",
    "ae38e2d388f9b634",
    "be59499d5beca27a",
    "e58d9cbecfb7dfb6",
    "549b015217a2090a",
    "f5c6e34bfdc1ead6",
    "604263177f28c892",
    // Thinking level: hover text naming why Auto picked the level.
    "694258dc75f5135d",
    "73242ceaac5bfee7",
    // Selection destinations and the linked success toast.
    "a3f488b311b42bbf",
    "359e30922346ea0f",
    "32dc877c8feb9f50",
    "1175571036d44290",
    "6014ba7870cd7258",
    "e8c638a4a33a9656",
    "fa5f23af0a202041",
    "6f8021a26e958bcd",
    "779eaa201979a6c0",
  ];
  const locales = manifest.overrides.filter((entry) =>
    entry.upstream.startsWith("apps/web/src/i18n/translations/"),
  );
  const upstreamLocales = NodeFS.readdirSync(
    NodePath.resolve(repo, "apps/web/src/i18n/translations"),
  )
    .filter((file) => file.endsWith(".json"))
    .map((file) => `apps/web/src/i18n/translations/${file}`);
  expect(locales.map((entry) => entry.upstream).sort()).toEqual(upstreamLocales.sort());
  for (const entry of locales) {
    const source = NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8");
    const original = JSON.parse(source);
    const translated = JSON.parse(applyEdits(source, entry as Override));
    for (const id of ids) expect(translated[id], entry.upstream).toBeTruthy();
    for (const id of ids) delete translated[id];
    expect(translated).toEqual(original);
  }
});

it("adds the fresh-session divider label to every mobile locale without changing existing translations", () => {
  const id = "b87d7b05e88320ea";
  const locales = manifest.overrides.filter((entry) =>
    entry.upstream.startsWith("apps/mobile/src/i18n/translations/"),
  );
  const upstreamLocales = NodeFS.readdirSync(
    NodePath.resolve(repo, "apps/mobile/src/i18n/translations"),
  )
    .filter((file) => file.endsWith(".json"))
    .map((file) => `apps/mobile/src/i18n/translations/${file}`);
  expect(locales.map((entry) => entry.upstream).sort()).toEqual(upstreamLocales.sort());
  for (const entry of locales) {
    const source = NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8");
    const original = JSON.parse(source);
    const translated = JSON.parse(applyEdits(source, entry as Override));
    expect(translated[id], entry.upstream).toBeTruthy();
    delete translated[id];
    // The thinking-effort feature adds its "auto · {level}" label to the same catalogs.
    delete translated["4b31ba2c57b7f5ee"];
    for (const draftCopyId of [
      "21eb7a3362e62e8d",
      "596ebbf3817af29a",
      "c96238bb2f757df0",
      "f7d20782e2767848",
      "6e4c31ff9afbd439",
      "10d0e3d2664fdabd",
      "2d89a111606441c9",
      "9d992cedd9897cee",
    ]) {
      expect(translated[draftCopyId], entry.upstream).toBeTruthy();
      delete translated[draftCopyId];
    }
    expect(translated).toEqual(original);
  }
});
