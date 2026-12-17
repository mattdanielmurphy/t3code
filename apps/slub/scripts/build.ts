// @effect-diagnostics nodeBuiltinImport:off -- Build-time filesystem and bundler orchestration.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import { build as pack } from "vite-plus/pack";
import { applyEdits, slubOverlay, type Override } from "./overlay.ts";
import { buildWebClient } from "./webClient.ts";
import { buildCommit, buildStamp, compatKey } from "./compatKey.ts";
import { app, repo, slub } from "./paths.ts";
import manifest from "../overrides.json" with { type: "json" };
import { checkBuiltBranding, renameSourceMapNames } from "./branding.ts";
import { loadSlubPublicEnvironment } from "./relayEnv.ts";
import { vocabulary } from "../predictionTable.ts";
import { slubVersion } from "./releaseIdentity.ts";

loadSlubPublicEnvironment();
const commit = buildCommit(repo);
process.env.APP_VERSION = slubVersion;
process.env.T3CODE_SINGLE_ORIGIN_DEV = "1";
process.env.T3CODE_DISABLE_AUTO_UPDATE = "1";
const desktopRoot = NodePath.resolve(repo, "apps/desktop");
const serverRoot = NodePath.resolve(repo, "apps/server");
try {
  await NodeFSP.rename(app, NodePath.join(NodeOS.homedir(), ".Trash", `slub-build-${Date.now()}`));
} catch (cause) {
  if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause;
}
await NodeFSP.mkdir(app, { recursive: true });
await NodeFSP.mkdir(NodePath.resolve(app, "apps/desktop/resources"), { recursive: true });
await NodeFSP.cp(
  NodePath.resolve(slub, "assets/icon.png"),
  NodePath.resolve(app, "apps/desktop/resources/icon.png"),
);

await NodeFSP.copyFile(
  NodePath.resolve(slub, "assets/composerSentence.py"),
  NodePath.resolve(app, "composerSentence.py"),
);
await NodeFSP.writeFile(NodePath.resolve(app, "composerVocabulary.txt"), vocabulary);
NodeChildProcess.execFileSync("swiftc", [
  NodePath.resolve(slub, "assets/ComposerSpelling.swift"),
  "-O",
  "-o",
  NodePath.resolve(app, "ComposerSpelling"),
]);
const client = NodePath.resolve(app, "apps/server/dist/client");
for (const [name, license] of [
  ["@echogarden/flite-wasi", "COPYING"],
  ["@bjorn3/browser_wasi_shim", "LICENSE-MIT"],
] as const) {
  await NodeFSP.copyFile(
    NodePath.resolve(slub, "node_modules", name, license),
    NodePath.resolve(app, "apps/desktop/resources", name.split("/")[1] + "-LICENSE.txt"),
  );
}
await buildWebClient(client, {
  stamp: buildStamp(repo),
  commit,
  key: compatKey(repo, manifest.overrides as Override[]),
});

process.chdir(serverRoot);
const serverConfig = (await import("../../server/vite.config.ts")).default;
await pack({
  ...serverConfig.pack,
  define: {
    ...serverConfig.pack.define,
    __T3CODE_BUILD_RELAY_CLIENT_OTLP_TRACES_URL__: JSON.stringify(""),
    __T3CODE_BUILD_RELAY_CLIENT_OTLP_TRACES_DATASET__: JSON.stringify(""),
    __T3CODE_BUILD_RELAY_CLIENT_OTLP_TRACES_TOKEN__: JSON.stringify(""),
  },
  config: false,
  cwd: serverRoot,
  outDir: NodePath.resolve(app, "apps/server/dist"),
  clean: false,
  plugins: [...serverConfig.pack.plugins, slubOverlay()],
});

process.chdir(desktopRoot);
const desktopConfig = (await import("../../desktop/vite.config.ts")).default;
const desktopPacks = desktopConfig.pack;
if (!desktopPacks) throw new Error("Upstream desktop pack config is missing");
for (const config of Array.isArray(desktopPacks) ? desktopPacks : [desktopPacks]) {
  const { onSuccess: _onSuccess, ...packConfig } = config;
  await pack({
    ...packConfig,
    config: false,
    cwd: desktopRoot,
    outDir: NodePath.resolve(app, "apps/desktop/dist-electron"),
    clean: false,
    plugins: [config.plugins, slubOverlay()],
  });
}

for (const name of ["desktop", "server"]) {
  const target = NodePath.resolve(app, `apps/${name}/node_modules`);
  try {
    await NodeFSP.access(target);
  } catch {
    await NodeFSP.symlink(NodePath.resolve(repo, `apps/${name}/node_modules`), target, "dir");
  }
}
// Upstream's helper script builds the Swift beside it, so edit a staged copy instead of the repo.
const swiftStage = NodePath.resolve(slub, "tmp/apple-speech-stage");
try {
  await NodeFSP.rename(
    swiftStage,
    NodePath.join(NodeOS.homedir(), ".Trash", `slub-apple-speech-stage-${Date.now()}`),
  );
} catch (cause) {
  if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) throw cause;
}
await NodeFSP.mkdir(NodePath.resolve(swiftStage, "apps/desktop/scripts"), { recursive: true });
await NodeFSP.mkdir(NodePath.resolve(swiftStage, "native/apple-speech"), { recursive: true });
await NodeFSP.cp(
  NodePath.resolve(desktopRoot, "scripts/build-apple-speech.mjs"),
  NodePath.resolve(swiftStage, "apps/desktop/scripts/build-apple-speech.mjs"),
);
for (const name of ["AppleSpeech.swift", "AppleSpeechEngine.swift"]) {
  const upstream = `native/apple-speech/${name}`;
  const source = await NodeFSP.readFile(NodePath.resolve(repo, upstream), "utf8");
  const entry = manifest.overrides.find((item) => item.upstream === upstream);
  await NodeFSP.writeFile(
    NodePath.resolve(swiftStage, upstream),
    entry ? applyEdits(source, entry as Override) : source,
  );
}
// oxlint-disable-next-line t3code/no-global-process-runtime -- Native builds target the host architecture.
const helper = NodePath.resolve(app, `native/apple-speech/build/${process.arch}/t3-apple-speech`);
const result = NodeChildProcess.spawnSync(
  "node",
  [NodePath.resolve(swiftStage, "apps/desktop/scripts/build-apple-speech.mjs"), "--output", helper],
  { stdio: "inherit" },
);
if (result.status !== 0) throw new Error("Apple Speech helper build failed");
await NodeFSP.mkdir(NodePath.resolve(slub, "dist/resources/apple-speech"), { recursive: true });
await NodeFSP.cp(helper, NodePath.resolve(slub, "dist/resources/apple-speech/t3-apple-speech"));
await NodeFSP.writeFile(
  NodePath.resolve(app, "package.json"),
  JSON.stringify(
    {
      name: "slub-desktop",
      productName: "Slub Code",
      version: slubVersion,
      t3codeCommitHash: commit,
      private: true,
      main: "apps/desktop/dist-electron/boot.cjs",
      description: "Slub Code personal coding app",
    },
    null,
    2,
  ),
);
console.log(`Slub built at ${app}`);
renameSourceMapNames(app);
checkBuiltBranding(app);
