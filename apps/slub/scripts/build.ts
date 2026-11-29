// @effect-diagnostics nodeBuiltinImport:off -- Build-time filesystem and bundler orchestration.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import { build as buildWeb } from "vite-plus";
import { build as pack } from "vite-plus/pack";
import { applyEdits, slubOverlay, type Override } from "./overlay.ts";
import { app, repo, slub } from "./paths.ts";
import manifest from "../overrides.json" with { type: "json" };

process.env.APP_VERSION = manifest.baseTag.slice(1);
process.env.T3CODE_SINGLE_ORIGIN_DEV = "1";
process.env.T3CODE_DISABLE_AUTO_UPDATE = "1";
const desktopRoot = NodePath.resolve(repo, "apps/desktop");
const webRoot = NodePath.resolve(repo, "apps/web");
const serverRoot = NodePath.resolve(repo, "apps/server");
await NodeFSP.mkdir(app, { recursive: true });
await NodeFSP.mkdir(NodePath.resolve(app, "apps/desktop/resources"), { recursive: true });
await NodeFSP.cp(
  NodePath.resolve(slub, "assets/icon.png"),
  NodePath.resolve(app, "apps/desktop/resources/icon.png"),
);

process.chdir(webRoot);
await buildWeb({
  configFile: NodePath.resolve(webRoot, "vite.config.ts"),
  root: webRoot,
  plugins: [slubOverlay()],
  worker: { plugins: () => [slubOverlay()] },
  build: { outDir: NodePath.resolve(app, "apps/server/dist/client"), emptyOutDir: true },
});

process.chdir(serverRoot);
const serverConfig = (await import("../../server/vite.config.ts")).default;
await pack({
  ...serverConfig.pack,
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
const rootPackage = JSON.parse(
  await NodeFSP.readFile(NodePath.resolve(slub, "package.json"), "utf8"),
);
await NodeFSP.writeFile(
  NodePath.resolve(app, "package.json"),
  JSON.stringify(
    {
      name: "slub-desktop",
      productName: "T3 Code (Slub)",
      version: rootPackage.version,
      private: true,
      main: "apps/desktop/dist-electron/boot.cjs",
      description: rootPackage.description,
    },
    null,
    2,
  ),
);
console.log(`Slub built at ${app}`);
