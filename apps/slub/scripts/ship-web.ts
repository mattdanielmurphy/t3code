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
import {
  WEB_STAMP_FILE,
  compatibleWebBundle,
  readWebStamp,
  shippedWebDir,
  type WebStamp,
} from "../webLane.ts";
import { checkBuiltBranding, renameSourceMapNames } from "./branding.ts";
import { buildCommit, buildStamp, compatKey, webInterfaceKey } from "./compatKey.ts";
import type { Override } from "./overlay.ts";
import { repo, slub } from "./paths.ts";
import { slubVersion } from "./releaseIdentity.ts";
import { buildWebClient } from "./webClient.ts";
import { webShipments } from "./webShipments.ts";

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
const interfaceKey = webInterfaceKey(repo, manifest.overrides as Override[]);
const fromBuild = args.includes("--from-build");
const commit = buildCommit(repo);
const mixed = key !== installed!.key;
if (fromBuild && alpha) fail("Only the stable updater can publish a prebuilt client.");
if (mixed && (!interfaceKey || installed!.interfaceKey !== interfaceKey)) {
  if (fromBuild) {
    console.log("Web client needs the new app's interfaces. Keeping the current frontend.");
    process.exit(0);
  }
  fail("The web client needs a full app update. Its interfaces differ from the installed version.");
}

const stageApp = NodePath.join(slub, "tmp/ship-web/app");
const stage = NodePath.join(stageApp, "apps/server/dist/client");
NodeFS.rmSync(NodePath.join(slub, "tmp/ship-web"), { recursive: true, force: true });
let stamp: WebStamp;
if (fromBuild) {
  // Reuse the audited renderer. Never add old lazy chunks to the signed package.
  const client = NodePath.join(slub, "dist/app/apps/server/dist/client");
  const built = readWebStamp(client);
  if (!built || built.key !== key || built.interfaceKey !== interfaceKey || built.commit !== commit)
    throw new Error("The staged web client does not match this checkout.");
  NodeFS.cpSync(client, stage, { recursive: true });
  stamp = { ...built, ...(mixed ? { targetKey: installed!.key } : {}) };
  NodeFS.writeFileSync(NodePath.join(stage, WEB_STAMP_FILE), JSON.stringify(stamp));
} else {
  process.env.APP_VERSION = slubVersion;
  process.env.T3CODE_SINGLE_ORIGIN_DEV = "1";
  process.env.T3CODE_DISABLE_AUTO_UPDATE = "1";
  stamp = {
    stamp: buildStamp(repo),
    commit,
    key,
    interfaceKey,
    ...(mixed ? { targetKey: installed!.key } : {}),
    ...(alpha ? { lane: "alpha" as const } : {}),
  };
  await buildWebClient(stage, stamp);
  renameSourceMapNames(stageApp);
  checkBuiltBranding(stageApp);
}

// Windows still on the old bundle lazy-load chunks by hashed name until they reload.
const previous = lanes.live(link) ?? (alpha ? lanes.live("current") : undefined);
const previousBundle = previous ? NodePath.join(webRoot, previous) : undefined;
const oldBundles =
  previousBundle && compatibleWebBundle(installed!, readWebStamp(previousBundle))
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

if (
  !NodeFS.existsSync(NodePath.join(stage, "index.html")) ||
  readWebStamp(bundled)?.key !== installed!.key ||
  !compatibleWebBundle(installed!, readWebStamp(stage))
) {
  fail("The web client or the installed app changed while staging the update.");
}
const name = String(Date.now());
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
      ? `Shipped web ${stamp.stamp} to the alpha lane in ${webRoot}. The alpha window reloads in a few seconds.`
      : `Shipped web ${stamp.stamp} to ${webRoot}. Open windows pick it up within a minute.`
  }\nUndo: bun run ship-web --rollback${flags}`,
);
if (!NodeFS.existsSync(NodePath.join(shippedWebDir(home, link), WEB_STAMP_FILE)))
  fail("The shipped bundle is missing its stamp.");
