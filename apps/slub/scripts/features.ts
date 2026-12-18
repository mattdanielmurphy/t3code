// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodeURL from "node:url";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import featuresFile from "../features.json" with { type: "json" };
import manifest from "../overrides.json" with { type: "json" };
import type { Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";

export type Feature = {
  id: string;
  name: string;
  summary: string;
  /** The upstream area a T3 change would have to touch to duplicate or clash with this feature. */
  area: string;
  /** Overlay files, relative to apps/slub. */
  files: string[];
  /** Upstream paths this feature shadows; each must be an entry in overrides.json. */
  upstream: string[];
  /** Upstream files changed outside overrides.json (for example by the build's HTML transform). */
  alsoTouches?: string[];
  /** Words a T3 commit or release note would likely use if it shipped the same capability. */
  keywords: string[];
};

/** An upstream module imported by Slub overlay code, with the names it relies on. */
export type UpstreamImport = { target: string; names: string[]; importers: string[] };

export const features: readonly Feature[] = featuresFile.features;
export const overrides: readonly Override[] = manifest.overrides;
export const SLUB_PREFIX = "apps/slub/";

/** Build and maintenance scripts. They change no app behaviour, so they belong to no feature. */
export const TOOLING = [
  "scripts/audit.ts",
  "scripts/build.ts",
  "scripts/checkOverlayEdits.ts",
  "scripts/features.ts",
  "scripts/overlay.ts",
  "scripts/package.ts",
  "scripts/paths.ts",
  "scripts/release.ts",
  "scripts/releaseIdentity.ts",
  "assets/entitlements.mac.plist",
  "scripts/icon.ts",
  "scripts/smoke-entry.cjs",
  "scripts/smoke.ts",
  "scripts/smokeEnvironment.ts",
  "scripts/start.ts",
  "scripts/typecheck.ts",
  "scripts/upgrade.ts",
  "scripts/update.sh",
  "scripts/share-mac.sh",
  "vite.config.ts",
  "vite.browser.config.ts",
];

/** Overlay files that ship behaviour: each must belong to a feature or be listed as tooling. */
export function overlaySourceFiles(root = slub): string[] {
  const list = (dir: string, pattern: RegExp) =>
    NodeFS.existsSync(NodePath.join(root, dir))
      ? NodeFS.readdirSync(NodePath.join(root, dir))
          .filter((name) => pattern.test(name))
          .map((name) => (dir ? `${dir}/${name}` : name))
      : [];
  return [
    ...list("", /\.(ts|tsx)$/),
    ...list("overrides", /./),
    ...list("assets", /./),
    ...list("scripts", /./),
    ...list("feedback", /\.(?:ts|sql)$|^\.env\.example$/),
    ...list("relay", /\.(?:ts|cjs)(?:\.template)?$|^\.env\.example$/),
    ...list("mobile", /\.(?:ts|tsx)(?:\.template)?$/),
  ]
    .filter((file) => !TOOLING.includes(file))
    .sort();
}

/** Problems that mean SLUB_FEATURES.md would be incomplete or wrong. Empty means complete. */
export function featureProblems(
  list: readonly Feature[],
  entries: readonly Override[],
  sourceFiles: readonly string[],
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const feature of list) {
    if (ids.has(feature.id)) problems.push(`Feature id ${feature.id} is used twice`);
    ids.add(feature.id);
    for (const upstream of feature.upstream)
      if (!entries.some((entry) => entry.upstream === upstream))
        problems.push(`${feature.id} lists ${upstream}, which is not in overrides.json`);
    for (const file of feature.files)
      if (!sourceFiles.includes(file))
        problems.push(`${feature.id} lists ${file}, which is not an overlay source file`);
  }
  for (const entry of entries)
    if (!list.some((feature) => feature.upstream.includes(entry.upstream)))
      problems.push(`Override ${entry.upstream} belongs to no feature in features.json`);
  for (const file of sourceFiles)
    if (!list.some((feature) => feature.files.includes(file)))
      problems.push(`Overlay file ${file} belongs to no feature (or add it to TOOLING)`);
  return problems;
}

/** Import specifiers and the names taken from each, from TypeScript source. */
export function parseImports(source: string): { specifier: string; names: string[] }[] {
  const found: { specifier: string; names: string[] }[] = [];
  const pattern = /^\s*(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/gm;
  for (const match of source.matchAll(pattern)) {
    const clause = match[1]!;
    const names: string[] = [];
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces)
      for (const part of braces[1]!.split(",")) {
        const name = part
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)[0]!
          .trim();
        if (name) names.push(name);
      }
    const head = clause
      .replace(/\{[\s\S]*\}/, "")
      .replace(/,/g, " ")
      .trim();
    if (head && !head.startsWith("*") && head !== "type") names.push("default");
    found.push({ specifier: match[2]!, names });
  }
  return found;
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/** Resolve an import to a repo-relative upstream file, or null for npm packages and overlay files. */
export function resolveImport(
  specifier: string,
  fromFile: string,
  exists: (path: string) => boolean,
  readFile: (path: string) => string | null,
): string | null {
  const bare = specifier.split("?")[0]!;
  let base: string | null = null;
  if (bare.startsWith(".")) base = NodePath.posix.join(NodePath.posix.dirname(fromFile), bare);
  else if (bare.startsWith("~/")) base = `apps/web/src/${bare.slice(2)}`;
  else if (bare.startsWith("@t3tools/")) {
    const [, name, ...rest] = bare.split("/");
    const pkgText = readFile(`packages/${name}/package.json`);
    if (!pkgText) return null;
    const exportsMap = JSON.parse(pkgText).exports ?? {};
    const entry = exportsMap[rest.length ? `./${rest.join("/")}` : "."];
    const target =
      typeof entry === "string" ? entry : (entry?.import ?? entry?.default ?? entry?.types);
    if (!target) return null;
    base = NodePath.posix.join(`packages/${name}`, target);
  }
  if (base === null || base.startsWith(SLUB_PREFIX)) return null;
  for (const extension of EXTENSIONS) if (exists(base + extension)) return base + extension;
  return null;
}

const workingTree = {
  exists: (path: string) =>
    NodeFS.existsSync(NodePath.join(repo, path)) &&
    !NodeFS.statSync(NodePath.join(repo, path)).isDirectory(),
  read: (path: string) =>
    NodeFS.existsSync(NodePath.join(repo, path))
      ? NodeFS.readFileSync(NodePath.join(repo, path), "utf8")
      : null,
};

/** Upstream modules a feature's own overlay code imports (its hidden dependencies). */
export function featureImports(feature: Feature, tree = workingTree): UpstreamImport[] {
  const byTarget = new Map<string, UpstreamImport>();
  for (const file of feature.files.filter((name) => /\.(ts|tsx)$/.test(name))) {
    const fromFile = SLUB_PREFIX + file;
    const source = tree.read(fromFile);
    if (!source) continue;
    for (const { specifier, names } of parseImports(source)) {
      const target = resolveImport(specifier, fromFile, tree.exists, tree.read);
      if (!target) continue;
      const item = byTarget.get(target) ?? { target, names: [], importers: [] };
      for (const name of names) if (!item.names.includes(name)) item.names.push(name);
      if (!item.importers.includes(file)) item.importers.push(file);
      byTarget.set(target, item);
    }
  }
  return [...byTarget.values()].sort((a, b) => a.target.localeCompare(b.target));
}

function describeOverride(entry: Override) {
  const how = entry.replacement
    ? `replaced by \`${entry.replacement}\``
    : `${entry.edits?.length ?? 0} exact edit${entry.edits?.length === 1 ? "" : "s"}`;
  return `\`${entry.upstream}\`: ${how}. ${entry.reason}.${entry.loud ? " Hand review on every upgrade." : ""}`;
}

export function renderFeaturesMarkdown(
  list: readonly Feature[] = features,
  entries: readonly Override[] = overrides,
  importsOf: (feature: Feature) => UpstreamImport[] = featureImports,
): string {
  const lines = [
    "# Slub features",
    "",
    "Every Slub change to T3 Code, one entry per feature. Generated by `bun run features`",
    "from `features.json`, `overrides.json` and the imports in the overlay source; do not",
    "edit it by hand. `bun run test` fails when this file is stale or when an override or",
    "overlay file belongs to no feature. The weekly upstream audit (`bun run audit`) checks",
    "each entry for duplicates and conflicts.",
    "",
    `Pinned to T3 ${manifest.baseTag}: ${list.length} features covering ${entries.length} upstream overrides.`,
  ];
  for (const feature of list) {
    lines.push("", `## ${feature.name}`, "", feature.summary, "");
    lines.push(`- **ID:** \`${feature.id}\``);
    lines.push(`- **Overlaps upstream:** ${feature.area}`);
    if (feature.files.length)
      lines.push(`- **Slub files:** ${feature.files.map((file) => `\`${file}\``).join(", ")}`);
    if (feature.upstream.length) {
      lines.push("- **Upstream overrides:**");
      for (const upstream of feature.upstream) {
        const entry = entries.find((item) => item.upstream === upstream);
        lines.push(
          `  - ${entry ? describeOverride(entry) : `\`${upstream}\`: missing from overrides.json`}`,
        );
      }
    }
    if (feature.alsoTouches?.length)
      lines.push(
        `- **Also touches:** ${feature.alsoTouches.map((file) => `\`${file}\``).join(", ")} (outside overrides.json)`,
      );
    const imports = importsOf(feature);
    if (imports.length) {
      lines.push("- **Upstream code it imports:**");
      for (const item of imports)
        lines.push(
          `  - \`${item.target}\`${item.names.length ? `: ${item.names.map((name) => `\`${name}\``).join(", ")}` : ""}`,
        );
    }
    lines.push(`- **Keywords the audit matches:** ${feature.keywords.join(", ")}`);
  }
  lines.push(
    "",
    "## Tooling (not features)",
    "",
    "These files build, test, package or audit the fork and change no app behaviour:",
    TOOLING.map((file) => `\`${file}\``).join(", ") + ".",
    "",
  );
  return lines.join("\n");
}

export const FEATURES_DOC = NodePath.resolve(slub, "SLUB_FEATURES.md");

function main() {
  const problems = featureProblems(features, overrides, overlaySourceFiles());
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
    return;
  }
  const rendered = renderFeaturesMarkdown();
  if (process.argv.includes("--check")) {
    const current = NodeFS.existsSync(FEATURES_DOC)
      ? NodeFS.readFileSync(FEATURES_DOC, "utf8")
      : "";
    if (current !== rendered) {
      console.error("SLUB_FEATURES.md is stale; run: bun run features");
      process.exitCode = 1;
    } else console.log("SLUB_FEATURES.md is complete and current.");
    return;
  }
  NodeFS.writeFileSync(FEATURES_DOC, rendered);
  console.log(`Wrote ${NodePath.relative(repo, FEATURES_DOC)} (${features.length} features).`);
}

if (import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1] ?? "")).href) main();
