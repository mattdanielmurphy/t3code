// @effect-diagnostics nodeBuiltinImport:off -- Local release tooling runs outside an Effect runtime.
// Ships only the web client to an installed Slub Code without restarting it, so running agents
// keep going. Open windows pick the new bundle up within a minute (apps/slub/useWebUpdate.ts).
//   bun run ship-web               build and ship
//   bun run ship-web --rollback    go back to the previous shipped bundle
//   --alpha       ship to (or roll back) the alpha window's lane only; stable windows keep theirs
//   --home <dir>  data folder (default T3CODE_HOME, else ~/.slub)
//   --app <path>  installed app whose server and shell the bundle must match
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import manifest from "../overrides.json" with { type: "json" };
import { WEB_STAMP_FILE, readWebStamp, shippedWebDir } from "../webLane.ts";
import { checkBuiltBranding, renameSourceMapNames } from "./branding.ts";
import { buildCommit, buildStamp, compatKey } from "./compatKey.ts";
import type { Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";
import { buildWebClient } from "./webClient.ts";
import { webShipments } from "./webShipments.ts";
import { assignBuildName } from "./buildName.ts";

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
const alpha = args.includes("--alpha");
const link = alpha ? "alpha" : "current";
const lanes = webShipments(webRoot);
const flags = `${alpha ? " --alpha" : ""}${option("--home") ? ` --home ${home}` : ""}`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

if (args.includes("--rollback")) {
  const previous = lanes.rollback(link);
  if (previous === undefined)
    fail(`No earlier ${alpha ? "alpha" : "shipped"} bundle to go back to.`);
  console.log(
    previous === null
      ? "Removed the alpha lane; the alpha window now shows the same bundle as stable."
      : `Rolled back${alpha ? " alpha" : ""} to ${readWebStamp(NodePath.join(webRoot, previous!))?.stamp ?? previous}.`,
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
const name = String(Date.now());
const stamp = {
  stamp: buildStamp(repo),
  commit: buildCommit(repo),
  key,
  buildName: assignBuildName(`web/${link}`, name),
  ...(alpha ? { lane: "alpha" as const } : {}),
};
await buildWebClient(stage, stamp);
renameSourceMapNames(stageApp);
checkBuiltBranding(stageApp);

// Windows still on the old bundle lazy-load chunks by hashed name until they reload.
const previous = lanes.live(link) ?? (alpha ? lanes.live("current") : undefined);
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

NodeFS.mkdirSync(webRoot, { recursive: true });
// Staged inside the slub checkout, so copy across volumes, then rename into place.
const incoming = NodePath.join(webRoot, `.incoming-${name}`);
NodeFS.cpSync(stage, incoming, { recursive: true });
NodeFS.renameSync(incoming, NodePath.join(webRoot, name));
lanes.flip(link, name);
lanes.prune();

console.log(
  `${
    alpha
      ? `Shipped web ${stamp.buildName} · ${stamp.stamp} to the alpha lane in ${webRoot}. The alpha window reloads in a few seconds.`
      : `Shipped web ${stamp.buildName} · ${stamp.stamp} to ${webRoot}. Open windows pick it up within a minute.`
  }\nUndo: bun run ship-web --rollback${flags}`,
);
if (!NodeFS.existsSync(NodePath.join(shippedWebDir(home, link), WEB_STAMP_FILE)))
  fail("The shipped bundle is missing its stamp.");
