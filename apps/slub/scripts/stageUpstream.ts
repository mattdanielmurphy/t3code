// @effect-diagnostics nodeBuiltinImport:off -- Staging leaves every upstream file untouched.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import {
  compoundNameStems,
  contextualEmphasis,
  contextualIts,
  contractions,
  emphasisLead,
  emphasisWords,
  literalPrefix,
  literalWords,
  nameCasing,
} from "../composerProse.ts";
import { proseSwift } from "./proseSwift.ts";
import manifest from "../overrides.json" with { type: "json" };
import { applyEdits, type Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";
import { applyMobileOverlay, renameMobileDisplayText } from "./mobileOverlay.ts";

export function auditedSource(upstream: string) {
  const entry = manifest.overrides.find((item) => item.upstream === upstream) as
    | Override
    | undefined;
  const bytes = NodeFS.readFileSync(NodePath.join(repo, upstream));
  if (!entry) return bytes.toString();
  const blob = NodeCrypto.createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  if (blob !== entry.blob) {
    // A whole-file replacement would silently drop the fork's own change, so it stops here.
    if (entry.replacement)
      throw new Error(`Slub override needs review: ${upstream} (blob changed)`);
    // Edits still apply exactly or applyEdits throws, as the desktop overlay does. A direct fork
    // edit (no blob refresh in overrides.json) must not block the iPhone build (2026-12-18).
    console.warn(`Slub override blob is stale (edits still apply): ${upstream}`);
  }
  return entry.replacement
    ? NodeFS.readFileSync(NodePath.join(slub, entry.replacement), "utf8")
    : applyEdits(bytes.toString(), entry);
}

// The mobile stage contains only these shared modules and the client contracts.
export function mobileSharedFiles() {
  const shared = new Set([
    "autoIntake.ts",
    "astraDelegationContext.ts",
    "ambiguityCheck.ts",
    "classifierModels.ts",
    "taskDraftBridge.ts",
    "taskDraftTransport.ts",
    "taskDraftNotice.ts",
    "taskDraftLabels.ts",
    "settlement.ts",
    "defaults.json",
    "inlineDictation.ts",
    "dictationProse.ts",
    "modelSwitchCopy.ts",
    "dictationCorrections.ts",
    "sharedCorrections.ts",
    "keyboardRules.ts",
  ]);
  return NodeFS.readdirSync(slub).filter(
    (name) => name.endsWith("Contract.ts") || shared.has(name),
  );
}

export function stageUpstream(
  kind: "mobile" | "relay",
  destinationPath = NodePath.join(slub, "tmp", `${kind}-build`),
) {
  const destination = NodePath.resolve(destinationPath);
  // The stage is regenerated from the repo on every build, so the old one is deleted outright, never
  // parked in the Trash (each mobile stage is ~800 MB). Only a stage inside apps/slub/tmp is deleted.
  if (NodeFS.existsSync(destination)) {
    if (!destination.startsWith(NodePath.join(slub, "tmp") + NodePath.sep))
      throw new Error(`Refusing to replace ${destination}: build stages live in apps/slub/tmp`);
    NodeFS.rmSync(destination, { recursive: true, force: true });
  }
  const upstream = kind === "mobile" ? "apps/mobile" : "infra/relay";
  const target = NodePath.join(destination, upstream);
  NodeFS.mkdirSync(target, { recursive: true });
  // The stage sits in apps/slub/tmp/, which the repo git-ignores. Inside an ignored folder Tailwind's
  // oxide scanner (run by uniwind on every bundle) drops its node_modules and .gitignore rules and
  // walks every pnpm symlink, which took Metro past 6 GB. Its own repo root restores those rules.
  NodeChildProcess.execFileSync("git", ["init", "-q", destination]);
  const source = NodePath.join(repo, upstream);
  NodeFS.cpSync(source, target, {
    recursive: true,
    // Only the app's generated ios/android dirs are skipped; local modules keep their native code.
    filter: (path) =>
      !/(?:^|\/)(?:node_modules|\.expo|\.alchemy|\.env(?:\.[^/]*)?)(?:\/|$)/.test(path) &&
      !/^(?:ios|android)(?:\/|$)/.test(NodePath.relative(source, path)),
  });
  for (const entry of manifest.overrides.filter((item) =>
    item.upstream.startsWith(`${upstream}/`),
  )) {
    NodeFS.writeFileSync(NodePath.join(destination, entry.upstream), auditedSource(entry.upstream));
  }
  if (kind === "mobile") {
    applyMobileOverlay(target);
    const composerTests = NodePath.join(target, "modules/t3-composer-editor/tests/ios/main.swift");
    const presentationTests = NodeFS.readFileSync(
      NodePath.join(slub, "tests/composerFormatting.swift.fixture"),
      "utf8",
    );
    NodeFS.writeFileSync(
      composerTests,
      presentationTests +
        "\n" +
        NodeFS.readFileSync(NodePath.join(slub, "tests/composerPrediction.swift.fixture"), "utf8") +
        "\n" +
        NodeFS.readFileSync(composerTests, "utf8"),
    );
    for (const file of [
      "ComposerFormatting.swift",
      "ComposerLayout.swift",
      "ComposerPairs.swift",
      "ComposerPrediction.swift",
      "ComposerProjectFields.swift",
    ]) {
      NodeFS.copyFileSync(
        NodePath.join(slub, "mobile", file),
        NodePath.join(target, "modules/t3-composer-editor/ios", file),
      );
    }
    // Use the same English vocabulary without crossing the native bridge on each keystroke.
    NodeFS.appendFileSync(
      NodePath.join(target, "modules/t3-composer-editor/ios/ComposerPairs.swift"),
      `
${proseSwift()}
private let literalPrefix = try! NSRegularExpression(pattern: #"${literalPrefix.source}"#)
private let contextualIts = try! NSRegularExpression(pattern: #"${contextualIts.source}"#)
private let contextualEmphasis = try! NSRegularExpression(pattern: #"${contextualEmphasis.source}"#, options: .caseInsensitive)
private let emphasisLead = try! NSRegularExpression(pattern: #"${emphasisLead.source}"#)
private let literalWords = Set("${[...literalWords].join(" ")}".split(separator: " "))
private let emphasisWords = Set("${[...emphasisWords].join(" ")}".split(separator: " "))
private let compoundNameStems = Set("${[...compoundNameStems].join(" ")}".split(separator: " "))
private let nameCasing = Dictionary(uniqueKeysWithValues: "${[...nameCasing.values()].join(" ")}".split(separator: " ").map { ($0.lowercased(), String($0)) })
` +
        `private let contractions = Dictionary(uniqueKeysWithValues: "${[...contractions.values()].join(" ")}".split(separator: " ").map { ($0.lowercased().replacingOccurrences(of: "'", with: ""), String($0)) })
`,
    );
    NodeFS.copyFileSync(
      NodePath.join(slub, "mobile/mobileLiveAudio.ts.template"),
      NodePath.join(target, "src/features/voice-input/mobileLiveAudio.ts"),
    );
  }
  // Preserve upstream relative imports/Metro workspace paths in an isolated mirror. Checked blobs
  // plus exact edits make config and worker upgrades fail loudly instead of silently inheriting T3.
  for (const name of ["scripts", "native", "node_modules", "third-party-licenses", "assets"]) {
    NodeFS.symlinkSync(NodePath.join(repo, name), NodePath.join(destination, name));
  }
  const stagedPackages = NodePath.join(destination, "packages");
  NodeFS.mkdirSync(stagedPackages);
  const copiedPackages = new Set(
    kind === "mobile" ? ["contracts", "client-runtime", "shared"] : ["contracts"],
  );
  const linkDependencies = (sourceModules: string, outputModules: string) => {
    NodeFS.mkdirSync(outputModules);
    for (const dependency of NodeFS.readdirSync(sourceModules)) {
      const source = NodePath.join(sourceModules, dependency);
      const output = NodePath.join(outputModules, dependency);
      if (dependency !== "@t3tools") {
        NodeFS.symlinkSync(source, output);
        continue;
      }
      NodeFS.mkdirSync(output);
      for (const name of NodeFS.readdirSync(source)) {
        NodeFS.symlinkSync(
          copiedPackages.has(name)
            ? NodePath.join(stagedPackages, name)
            : NodePath.join(source, name),
          NodePath.join(output, name),
        );
      }
    }
  };
  for (const entry of NodeFS.readdirSync(NodePath.join(repo, "packages"))) {
    const source = NodePath.join(repo, "packages", entry);
    const output = NodePath.join(stagedPackages, entry);
    if (!copiedPackages.has(entry)) {
      NodeFS.symlinkSync(source, output);
      continue;
    }
    NodeFS.cpSync(source, output, {
      recursive: true,
      filter: (path) => !path.includes("/node_modules"),
    });
    linkDependencies(NodePath.join(source, "node_modules"), NodePath.join(output, "node_modules"));
    for (const override of manifest.overrides.filter((item) =>
      entry === "client-runtime"
        ? item.upstream.startsWith("packages/client-runtime/src/voice-input/") ||
          (kind === "mobile" &&
            [
              "packages/client-runtime/src/userMessage.ts",
              "packages/client-runtime/src/connection/model.ts",
              "packages/client-runtime/src/connection/supervisor.ts",
              "packages/client-runtime/src/state/server.ts",
              "packages/client-runtime/src/rpc/client.ts",
            ].includes(item.upstream))
        : entry === "contracts"
          ? kind === "mobile"
            ? item.upstream.startsWith("packages/contracts/src/")
            : item.upstream === "packages/contracts/src/relay.ts"
          : item.upstream === "packages/shared/src/t3McpToolPresentation.ts",
    )) {
      NodeFS.writeFileSync(
        NodePath.join(destination, override.upstream),
        auditedSource(override.upstream),
      );
    }
  }
  if (kind === "mobile") {
    // These labels and ICU sentences are looked up together, so brand both copies.
    for (const file of [
      "shared/src/t3McpToolPresentation.ts",
      "client-runtime/src/work-log/t3ToolSentences.ts",
    ]) {
      const path = NodePath.join(stagedPackages, file);
      NodeFS.writeFileSync(path, renameMobileDisplayText(NodeFS.readFileSync(path, "utf8")));
    }
  }
  linkDependencies(
    NodePath.join(repo, upstream, "node_modules"),
    NodePath.join(target, "node_modules"),
  );
  if (kind === "relay")
    NodeFS.copyFileSync(
      NodePath.join(slub, "phoneSignIn.ts"),
      NodePath.join(target, "src/slubPhoneSignIn.ts"),
    );
  NodeFS.mkdirSync(NodePath.join(destination, "apps"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(destination, "apps/slub"), { recursive: true });
  if (kind === "mobile") {
    linkDependencies(
      NodePath.join(slub, "node_modules"),
      NodePath.join(destination, "apps/slub/node_modules"),
    );
    for (const name of mobileSharedFiles()) {
      NodeFS.copyFileSync(NodePath.join(slub, name), NodePath.join(destination, "apps/slub", name));
    }
  }
  NodeFS.symlinkSync(NodePath.join(slub, "assets"), NodePath.join(destination, "apps/slub/assets"));
  for (const name of [
    "package.json",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "tsconfig.effect.json",
    "third-party-licenses.config.json",
  ]) {
    const source = NodePath.join(repo, name);
    if (NodeFS.existsSync(source)) NodeFS.copyFileSync(source, NodePath.join(destination, name));
  }
  return target;
}
