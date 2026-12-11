// @effect-diagnostics nodeBuiltinImport:off -- Build-time source and output auditing.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";

import { repo } from "./paths.ts";

const requireDesktop = NodeModule.createRequire(
  NodePath.resolve(repo, "apps/desktop/package.json"),
);
const { hashMessage } = requireDesktop("gt-i18n/internal") as {
  hashMessage: (message: unknown, options: { $format?: string }) => string;
};

// These strings identify existing directories, rather than the product displayed to a person.
export const functionalBranding = [
  {
    file: "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
    text: 'const V1_PROFILE_NAMES = ["T3 Code (Alpha)", "t3code"];',
  },
  {
    file: "apps/desktop/src/app/DesktopUserData.ts",
    text: '? { current: "t3code-dev", legacy: "T3 Code (Dev)" }',
  },
  {
    file: "apps/desktop/src/app/DesktopUserData.ts",
    text: ': { current: "t3code-v2", legacy: "T3 Code (Alpha)" };',
  },
] as const;

export const functionalContexts = [
  /(?<![\w$.])(?:join|setPath|(?:NodePath|Path|path)\.(?:join|resolve))\([^)]*T3 Code/,
  /[\\/]T3 Code/,
  /T3 Code(?: \((?:Alpha|Beta|Dev)\))?(?:\/|\\(?!['"nrt.]))/,
];
export const functionalFiles: readonly string[] = functionalBranding.map(({ file }) => file);
export const preservedNames = [
  "t3code://",
  "T3CODE_",
  "t3-code",
  "T3 Chat",
  "T3.workflow",
  "T3.Env",
] as const;

export function renameDisplayText(source: string): string {
  return source
    .replace(/Sign in to T3\s+Connect/g, "Sign in to your Slub account")
    .replace(/T3\s+Connect/g, "Slub account")
    .replace(
      /T3%20Code|T3 Code|(?:\b|(?<=\\n))T3(?=\s+(?!Connect\b|Chat\b)\p{L}|'s\b|["']|<\/|$|[^\x00-\x7F])/gu,
      (text) => (text === "T3 Code" ? "Slub Code" : text === "T3%20Code" ? "Slub%20Code" : "Slub"),
    );
}

export function renameSource(source: string, file: string): string {
  const protectedText: string[] = [];
  // Translation contexts are lookup metadata, even when their prose names the old product.
  source = source.replace(/\$context:\s*(["'])(?:\\.|(?!\1)[^\\])*?\1/g, (context) => {
    const marker = `__SLUB_FUNCTIONAL_BRANDING_${protectedText.length}__`;
    protectedText.push(context);
    return marker;
  });
  for (const entry of functionalBranding.filter((entry) => entry.file === file)) {
    if (source.split(entry.text).length !== 2)
      throw new Error(`Slub branding allowlist needs review: ${file}: ${entry.text}`);
    const marker = `__SLUB_FUNCTIONAL_BRANDING_${protectedText.length}__`;
    protectedText.push(entry.text);
    source = source.replace(entry.text, marker);
  }
  if (
    (functionalFiles.includes(file) && source.includes("T3 Code")) ||
    functionalContexts.some((context) => context.test(source))
  )
    throw new Error(
      `Slub branding matched a functional context: ${file}: ${functionalContexts.flatMap((context) => source.match(context) ?? []).join("; ")}`,
    );
  source = renameDisplayText(source);
  return source.replace(
    /__SLUB_FUNCTIONAL_BRANDING_(\d+)__/g,
    (_, index: string) => protectedText[Number(index)]!,
  );
}

// GT keys hash the English message. Add aliases for the renamed source, including JSX's
// pre-indexed catalog strings, so switching languages still resolves the same translation.
function renameTranslation(value: unknown, rename: (text: string) => string): unknown {
  if (typeof value === "string") return rename(value);
  if (Array.isArray(value)) return value.map((child) => renameTranslation(child, rename));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, renameTranslation(child, rename)]),
    );
  return value;
}

export function renameCatalog(
  source: string,
  english: Record<string, unknown>,
  rename = renameDisplayText,
): string {
  const catalog = JSON.parse(source) as Record<string, unknown>;
  const renamed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(catalog)) {
    renamed[key] = renameTranslation(value, rename);
    const original = english[key];
    const display = renameTranslation(original, rename);
    if (!original || JSON.stringify(original) === JSON.stringify(display)) continue;
    const options = [{ $format: "ICU" }, { $format: "JSX" }, {}].find(
      (options) => hashMessage(original, options) === key,
    );
    if (!options) throw new Error(`Slub translation hash needs review: ${key}`);
    renamed[hashMessage(display, options)] = renamed[key];
  }
  return JSON.stringify(renamed);
}

export function transformBranding(source: string, id: string): string | undefined {
  const file = NodePath.relative(repo, id.split("?")[0]!).split(NodePath.sep).join("/");
  if (
    !/^(?:apps\/(?:web|server|desktop)\/|packages\/)/.test(file) ||
    file.includes("/node_modules/") ||
    !/\.(?:[cm]?[jt]sx?|json|html|css)$/.test(file)
  )
    return;
  if (/apps\/(?:web|desktop)\/src\/i18n\/translations\/[^/]+\.json$/.test(file)) {
    const english = JSON.parse(
      NodeFS.readFileSync(NodePath.resolve(repo, NodePath.dirname(file), "en.json"), "utf8"),
    ) as Record<string, unknown>;
    return renameCatalog(source, english);
  }
  return renameSource(source, file);
}

export const outputAllowlist = [
  {
    text: 'legacy: "T3 Code (Alpha)"',
    files: /^apps\/desktop\/dist-electron\/main\.cjs$/,
    reason: "Legacy Chromium directory lookup",
  },
  {
    text: 'legacy: "T3 Code (Dev)"',
    files: /^apps\/desktop\/dist-electron\/main\.cjs$/,
    reason: "Legacy development Chromium directory lookup",
  },
  {
    text: 'const V1_PROFILE_NAMES = ["T3 Code (Alpha)", "t3code"];',
    files: /^apps\/desktop\/dist-electron\/main\.cjs$/,
    reason: "Version-one Chromium directory migration",
  },
  {
    text: "$context:`a T3 Code server to pick`",
    files: /^apps\/server\/dist\/client\/assets\/_chat\.workflows-[\w-]+\.js$/,
    reason: "GT translation lookup context, not displayed",
  },
  {
    text: "$context:`noun, the T3 Code server`",
    files: /^apps\/server\/dist\/client\/assets\/ThreadRouteView-[\w-]+\.js$/,
    reason: "GT translation lookup context, not displayed",
  },
] as const;

export function remainingBranding(source: string, file: string): string[] {
  for (const entry of outputAllowlist)
    if (entry.files.test(file)) source = source.replaceAll(entry.text, "");
  return [...source.matchAll(/T3 Code|T3\s+Connect/g)].map((hit) =>
    source.slice(Math.max(0, hit.index - 55), hit.index + 100),
  );
}

function* builtTextFiles(dir: string): Generator<string> {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name === "node_modules") continue;
    const path = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) yield* builtTextFiles(path);
    else if (/\.(?:[cm]?js|json|html|css|svg|map|webmanifest)$/.test(entry.name)) yield path;
  }
}

export function renameSourceMapNames(root: string): void {
  // React Compiler retains JSX snippets as mapping names after Vite's bundle hooks finish.
  for (const path of builtTextFiles(root)) {
    if (!path.endsWith(".map")) continue;
    const map = JSON.parse(NodeFS.readFileSync(path, "utf8")) as { names?: string[] };
    if (map.names) map.names = map.names.map(renameDisplayText);
    NodeFS.writeFileSync(path, JSON.stringify(map));
  }
}

export function checkBuiltBranding(root: string): void {
  let checked = 0;
  const failures: string[] = [];
  for (const path of builtTextFiles(root)) {
    checked++;
    const file = NodePath.relative(root, path).split(NodePath.sep).join("/");
    failures.push(
      ...remainingBranding(NodeFS.readFileSync(path, "utf8"), file).map((hit) => `${file}: ${hit}`),
    );
  }
  if (!checked) throw new Error("Slub branding audit found no built files");
  if (failures.length) throw new Error(`Unreviewed built branding:\n${failures.join("\n")}`);
  console.log(`Slub branding audit passed (${checked} built files)`);
}
