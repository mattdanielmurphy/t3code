// @effect-diagnostics nodeBuiltinImport:off -- Reads the generated feature list from disk.
import * as NodeFS from "node:fs";

import { expect, it } from "vite-plus/test";
import {
  FEATURES_DOC,
  featureProblems,
  features,
  overlaySourceFiles,
  overrides,
  parseImports,
  renderFeaturesMarkdown,
  resolveImport,
} from "../scripts/features";
import { indexOverrides } from "../scripts/overlay";
import composerPairs from "../composerPairs.ts?raw";
import composerFocus from "../composerSurfaceFocus.ts?raw";
import predictionExtension from "../InlinePredictionExtension.ts?raw";
import projectFields from "../mobile/projectFieldPresentation.ts?raw";

// Only the staged composers import these helpers. Check the actual names inserted by the overlay.
it.each([
  ["apps/web/src/components/ComposerPromptEditorTiptap.tsx", "composerPairs", composerPairs],
  ["apps/web/src/components/chat/ChatComposer.tsx", "composerSurfaceFocus", composerFocus],
  [
    "apps/web/src/components/ComposerPromptEditorTiptap.tsx",
    "InlinePredictionExtension",
    predictionExtension,
  ],
  ["apps/mobile/src/native/T3ComposerEditor.ios.tsx", "projectFieldPresentation", projectFields],
])("resolves the staged composer helper exports in %s", (path, module, source) => {
  const entry = overrides.find((override) => override.upstream === path);
  const helper = entry?.edits
    ?.flatMap(({ after }) => after.split("\n").flatMap(parseImports))
    .find(({ specifier }) => specifier.endsWith(`/slub/${module}`));
  expect(helper?.names.length).toBeGreaterThan(0);
  for (const name of helper?.names ?? []) {
    expect(source).toContain(`export function ${name}(`);
  }
});

it("gives every override and overlay source file a feature entry", () => {
  expect(featureProblems(features, overrides, overlaySourceFiles())).toEqual([]);
});

it("fails when an override or overlay file has no feature", () => {
  const extra = { upstream: "apps/web/src/new.ts", blob: "x", reason: "New thing", edits: [] };
  expect(featureProblems(features, [...overrides, extra], overlaySourceFiles())).toEqual([
    "Override apps/web/src/new.ts belongs to no feature in features.json",
  ]);
  expect(featureProblems(features, overrides, [...overlaySourceFiles(), "readAloud.ts"])).toEqual([
    "Overlay file readAloud.ts belongs to no feature (or add it to TOOLING)",
  ]);
});

it("rejects a duplicate source override before the build can shadow it", () => {
  const [entry] = overrides;
  if (!entry) throw new Error("Expected an override to test");
  expect(() => indexOverrides([entry, { ...entry }])).toThrow(
    `Duplicate Slub override for ${entry.upstream}`,
  );
});

it("keeps SLUB_FEATURES.md in step with its sources", () => {
  expect(NodeFS.readFileSync(FEATURES_DOC, "utf8")).toBe(renderFeaturesMarkdown());
});

it("reads named, type, default and multi-line imports", () => {
  expect(
    parseImports(`import { a, type B, c as d } from "./x";
import Def, { e } from "y";
import * as Ns from "z";
import type {
  F,
} from "w";`),
  ).toEqual([
    { specifier: "./x", names: ["a", "B", "c"] },
    { specifier: "y", names: ["e", "default"] },
    { specifier: "z", names: [] },
    { specifier: "w", names: ["F"] },
  ]);
});

it("resolves overlay imports to upstream files and skips overlay and npm modules", () => {
  const files = new Set(["apps/web/src/speech/appleSpeech.ts", "packages/contracts/src/index.ts"]);
  const exists = (path: string) => files.has(path);
  const read = (path: string) =>
    path === "packages/contracts/package.json"
      ? JSON.stringify({ exports: { ".": { import: "./src/index.ts" } } })
      : null;
  const from = "apps/slub/overrides/browserVoiceInput.ts";
  expect(resolveImport("../../web/src/speech/appleSpeech", from, exists, read)).toBe(
    "apps/web/src/speech/appleSpeech.ts",
  );
  expect(resolveImport("@t3tools/contracts", from, exists, read)).toBe(
    "packages/contracts/src/index.ts",
  );
  expect(resolveImport("../groqFallback", from, exists, read)).toBeNull();
  expect(resolveImport("react", from, exists, read)).toBeNull();
});
