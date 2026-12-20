// @effect-diagnostics nodeBuiltinImport:off -- Staged mobile sources are build artifacts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { renameCatalog, renameDisplayText } from "./branding.ts";
import { slub } from "./paths.ts";

export function renameMobileDisplayText(text: string) {
  return renameDisplayText(
    text.replaceAll("T3 Connect", "Slub account").replaceAll("T3 Account", "Slub account"),
  );
}

export function applyMobileOverlay(target: string) {
  const ownSources = NodePath.join(target, "src/slub");
  NodeFS.mkdirSync(ownSources, { recursive: true });
  for (const name of NodeFS.readdirSync(NodePath.join(slub, "mobile"))) {
    if (/\.tsx?$/.test(name))
      NodeFS.copyFileSync(NodePath.join(slub, "mobile", name), NodePath.join(ownSources, name));
  }
  for (const name of [
    "projectTagEditing.ts",
    "inlinePrediction.ts",
    "predictionTable.ts",
    "projectTags.ts",
    "slubTheme.ts",
    "projectThread.ts",
    "projectDisplayName.ts",
    "thinkingEffort.ts",
    "modelIconArt.ts",
  ]) {
    NodeFS.copyFileSync(NodePath.join(slub, name), NodePath.join(ownSources, name));
  }
  NodeFS.copyFileSync(
    NodePath.join(slub, "overrides/slubMark.ts"),
    NodePath.join(ownSources, "slubMark.ts"),
  );
  const translations = NodePath.join(target, "src/i18n/translations");
  const english = JSON.parse(
    NodeFS.readFileSync(NodePath.join(translations, "en.json"), "utf8"),
  ) as Record<string, unknown>;
  function walk(directory: string) {
    for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
      const path = NodePath.join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && /\.(?:tsx?|jsx?|json|css|swift|strings|plist)$/.test(entry.name)) {
        const source = NodeFS.readFileSync(path, "utf8");
        const next =
          NodePath.dirname(path) === translations
            ? renameCatalog(source, english, renameMobileDisplayText)
            : renameMobileDisplayText(source);
        if (next !== source) NodeFS.writeFileSync(path, next);
      }
    }
  }
  walk(target);
}
