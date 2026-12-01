// @effect-diagnostics nodeBuiltinImport:off -- Staging leaves every upstream file untouched.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import manifest from "../overrides.json" with { type: "json" };
import { applyEdits, type Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";
import { applyMobileOverlay } from "./mobileOverlay.ts";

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
  if (blob !== entry.blob)
    throw new Error(`Slub override needs review: ${upstream} (blob changed)`);
  return entry.replacement
    ? NodeFS.readFileSync(NodePath.join(slub, entry.replacement), "utf8")
    : applyEdits(bytes.toString(), entry);
}

export function stageUpstream(kind: "mobile" | "relay") {
  const destination = NodePath.join(slub, "tmp", `${kind}-build`);
  if (NodeFS.existsSync(destination)) {
    NodeFS.renameSync(
      destination,
      NodePath.join(process.env.HOME!, ".Trash", `slub-${kind}-${Date.now()}`),
    );
  }
  const upstream = kind === "mobile" ? "apps/mobile" : "infra/relay";
  const target = NodePath.join(destination, upstream);
  NodeFS.mkdirSync(target, { recursive: true });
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
  if (kind === "mobile") applyMobileOverlay(target);
  // Preserve upstream relative imports/Metro workspace paths in an isolated mirror. Checked blobs
  // plus exact edits make config and worker upgrades fail loudly instead of silently inheriting T3.
  for (const name of ["scripts", "native", "node_modules", "third-party-licenses", "assets"]) {
    NodeFS.symlinkSync(NodePath.join(repo, name), NodePath.join(destination, name));
  }
  const stagedPackages = NodePath.join(destination, "packages");
  NodeFS.mkdirSync(stagedPackages);
  for (const entry of NodeFS.readdirSync(NodePath.join(repo, "packages"))) {
    const source = NodePath.join(repo, "packages", entry);
    const output = NodePath.join(stagedPackages, entry);
    if (entry !== "contracts" && !(kind === "mobile" && entry === "client-runtime")) {
      NodeFS.symlinkSync(source, output);
      continue;
    }
    NodeFS.cpSync(source, output, {
      recursive: true,
      filter: (path) => !path.includes("/node_modules"),
    });
    NodeFS.symlinkSync(
      NodePath.join(source, "node_modules"),
      NodePath.join(output, "node_modules"),
    );
    for (const override of manifest.overrides.filter((item) =>
      entry === "client-runtime"
        ? item.upstream.startsWith("packages/client-runtime/src/voice-input/")
        : item.upstream === "packages/contracts/src/relay.ts" ||
          (kind === "mobile" && item.upstream === "packages/contracts/src/speech.ts"),
    )) {
      NodeFS.writeFileSync(
        NodePath.join(destination, override.upstream),
        auditedSource(override.upstream),
      );
    }
  }
  const modules = NodePath.join(target, "node_modules");
  NodeFS.mkdirSync(modules);
  for (const entry of NodeFS.readdirSync(NodePath.join(repo, upstream, "node_modules"))) {
    const source = NodePath.join(repo, upstream, "node_modules", entry);
    const output = NodePath.join(modules, entry);
    if (entry !== "@t3tools") {
      NodeFS.symlinkSync(source, output);
      continue;
    }
    NodeFS.mkdirSync(output);
    for (const name of NodeFS.readdirSync(source)) {
      NodeFS.symlinkSync(
        name === "contracts" || (kind === "mobile" && name === "client-runtime")
          ? NodePath.join(stagedPackages, name)
          : NodePath.join(source, name),
        NodePath.join(output, name),
      );
    }
  }
  if (kind === "relay")
    NodeFS.copyFileSync(
      NodePath.join(slub, "phoneSignIn.ts"),
      NodePath.join(target, "src/slubPhoneSignIn.ts"),
    );
  NodeFS.mkdirSync(NodePath.join(destination, "apps"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(destination, "apps/slub"), { recursive: true });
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
