// @effect-diagnostics nodeBuiltinImport:off -- Local release tooling runs outside an Effect runtime.
// Ships only the web client to an installed Slub Code without restarting it, so running agents
// keep going. Open windows pick the new bundle up within a minute (apps/slub/useWebUpdate.ts).
//   bun run ship-web               build and ship
//   bun run ship-web --rollback    go back to the previous shipped bundle
//   --home <dir>  data folder (default T3CODE_HOME, else ~/.slub)
//   --app <path>  installed app whose server and shell the bundle must match
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import manifest from "../overrides.json" with { type: "json" };
import { WEB_STAMP_FILE, readWebStamp } from "../webLane.ts";
import { checkBuiltBranding, renameSourceMapNames } from "./branding.ts";
import { buildCommit, buildStamp, compatKey } from "./compatKey.ts";
import type { Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";
import { buildWebClient } from "./webClient.ts";

/** Shipped bundles kept besides the live one, for rollback and for windows still on an older one. */
const KEEP = 3;

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const home = NodePath.resolve(
  option("--home") ?? process.env.T3CODE_HOME ?? NodePath.join(NodeOS.homedir(), ".slub"),
);
const appPath = NodePath.resolve(option("--app") ?? "/Applications/Slub Code.app");
const webRoot = NodePath.join(home, "web");
const current = NodePath.join(webRoot, "current");

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

/** Bundle folders, oldest first. Names are build times in ms. */
const bundles = () =>
  NodeFS.existsSync(webRoot)
    ? NodeFS.readdirSync(webRoot)
        .filter((name) => /^\d+$/.test(name))
        .sort((a, b) => Number(a) - Number(b))
    : [];
const live = () => {
  try {
    return NodePath.basename(NodeFS.readlinkSync(current));
  } catch {
    return undefined;
  }
};
/** Atomic: windows never see a half-written link. */
const flip = (name: string) => {
  const next = NodePath.join(webRoot, `current.next-${process.pid}`);
  NodeFS.symlinkSync(name, next);
  NodeFS.renameSync(next, current);
};

if (args.includes("--rollback")) {
  const all = bundles();
  const index = all.indexOf(live() ?? "");
  if (index < 1) fail("No earlier shipped bundle to go back to.");
  const previous = all[index - 1]!;
  flip(previous);
  console.log(
    `Rolled back to ${readWebStamp(NodePath.join(webRoot, previous))?.stamp ?? previous}.`,
  );
  process.exit(0);
}

const bundled = NodePath.join(appPath, "Contents/Resources/app/apps/server/dist/client");
const installed = readWebStamp(bundled);
if (!installed)
  fail(
    `${appPath} was built before web updates existed. Install one full build first:\n` +
      "  bun run build && bun run package, then scripts/switch-over.sh from Terminal.app",
  );
const key = compatKey(repo, manifest.overrides as Override[]);
if (key !== installed!.key)
  fail(
    "Server, desktop or shared code changed since the installed app was built, so this needs a full app update:\n" +
      "  bun run build && bun run package, then scripts/switch-over.sh from Terminal.app",
  );

process.env.APP_VERSION = manifest.baseTag.slice(1);
process.env.T3CODE_SINGLE_ORIGIN_DEV = "1";
process.env.T3CODE_DISABLE_AUTO_UPDATE = "1";

// Same layout as dist/app, so the branding audit's path rules apply unchanged.
const stageApp = NodePath.join(slub, "tmp/ship-web/app");
const stage = NodePath.join(stageApp, "apps/server/dist/client");
NodeFS.rmSync(NodePath.join(slub, "tmp/ship-web"), { recursive: true, force: true });
const stamp = { stamp: buildStamp(repo), commit: buildCommit(repo), key };
await buildWebClient(stage, stamp);
renameSourceMapNames(stageApp);
checkBuiltBranding(stageApp);

// Windows still on the old bundle lazy-load chunks by hashed name until they reload.
const previous = live();
const previousBundle = previous ? NodePath.join(webRoot, previous) : undefined;
const oldBundles =
  previousBundle && readWebStamp(previousBundle)?.key === key
    ? [previousBundle, bundled]
    : [bundled];
const newAssets = NodePath.join(stage, "assets");
for (const dir of oldBundles) {
  const oldAssets = NodePath.join(dir, "assets");
  if (!NodeFS.existsSync(oldAssets)) continue;
  for (const name of NodeFS.readdirSync(oldAssets)) {
    const target = NodePath.join(newAssets, name);
    if (!NodeFS.existsSync(target)) NodeFS.copyFileSync(NodePath.join(oldAssets, name), target);
  }
}

const name = String(Date.now());
NodeFS.mkdirSync(webRoot, { recursive: true });
// Staged inside the slub checkout, so copy across volumes, then rename into place.
const incoming = NodePath.join(webRoot, `.incoming-${name}`);
NodeFS.cpSync(stage, incoming, { recursive: true });
NodeFS.renameSync(incoming, NodePath.join(webRoot, name));
flip(name);

// Shipped bundles are generated output; older ones are deleted, not trashed.
const all = bundles();
for (const old of all.slice(0, Math.max(0, all.length - KEEP))) {
  if (old !== name) NodeFS.rmSync(NodePath.join(webRoot, old), { recursive: true, force: true });
}

console.log(
  `Shipped web ${stamp.stamp} to ${webRoot}. Open windows pick it up within a minute.\n` +
    `Undo: bun run ship-web --rollback${option("--home") ? ` --home ${home}` : ""}`,
);
if (!NodeFS.existsSync(NodePath.join(current, WEB_STAMP_FILE)))
  fail("The shipped bundle is missing its stamp.");
