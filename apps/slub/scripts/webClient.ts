// @effect-diagnostics nodeBuiltinImport:off -- Build-time filesystem and bundler orchestration.
import * as NodeBuffer from "node:buffer";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { build as buildWeb } from "vite-plus";
import { applyEdits, slubOverlay } from "./overlay.ts";
import sidebarPatch from "./sidebarWebPatch.json" with { type: "json" };
import { repo, slub } from "./paths.ts";
import { WEB_STAMP_FILE, type WebStamp } from "../webLane.ts";
import { loadSlubPublicEnvironment } from "./relayEnv.ts";

/** Builds the Slub web client into `outDir`, with Slub icons, manifest name and its stamp. */
export async function buildWebClient(outDir: string, stamp: WebStamp): Promise<void> {
  loadSlubPublicEnvironment();
  const webRoot = NodePath.resolve(repo, "apps/web");
  const cwd = process.cwd();
  process.chdir(webRoot);
  try {
    await buildWeb({
      configFile: NodePath.resolve(webRoot, "vite.config.ts"),
      root: webRoot,
      plugins: [
        slubOverlay(),
        // Globe backport of d0a5040c8a. Only the browser bundle uses this edit.
        {
          name: "slub:sidebar-web",
          enforce: "pre",
          transform(source, id) {
            if (id.split("?")[0] !== NodePath.resolve(repo, sidebarPatch.upstream)) return;
            return { code: applyEdits(source, sidebarPatch), map: null };
          },
        },
      ],
      define: {
        "import.meta.env.VITE_RELAY_OTLP_TRACES_URL": JSON.stringify(""),
        "import.meta.env.VITE_RELAY_OTLP_TRACES_DATASET": JSON.stringify(""),
        "import.meta.env.VITE_RELAY_OTLP_TRACES_TOKEN": JSON.stringify(""),
      },
      worker: { plugins: () => [slubOverlay()] },
      build: { outDir, emptyOutDir: true },
    });
  } finally {
    process.chdir(cwd);
  }

  for (const [name, size] of [
    ["favicon-16x16.png", 16],
    ["favicon-32x32.png", 32],
    ["apple-touch-icon.png", 180],
    ["icon-192x192.png", 192],
    ["icon-512x512.png", 512],
  ] as const) {
    const result = NodeChildProcess.spawnSync(
      "sips",
      [
        "-z",
        String(size),
        String(size),
        NodePath.resolve(slub, "assets/icon.png"),
        "--out",
        NodePath.join(outDir, name),
      ],
      { stdio: "ignore" },
    );
    if (result.status !== 0) throw new Error(`Slub web icon generation failed: ${name}`);
  }
  const favicon = await NodeFSP.readFile(NodePath.join(outDir, "favicon-32x32.png"));
  const ico = NodeBuffer.Buffer.alloc(22);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = 32;
  ico[7] = 32;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(favicon.length, 14);
  ico.writeUInt32LE(22, 18);
  await NodeFSP.writeFile(
    NodePath.join(outDir, "favicon.ico"),
    NodeBuffer.Buffer.concat([ico, favicon]),
  );
  const webManifestPath = NodePath.join(outDir, "manifest.webmanifest");
  const webManifest = JSON.parse(await NodeFSP.readFile(webManifestPath, "utf8"));
  await NodeFSP.writeFile(
    webManifestPath,
    JSON.stringify({ ...webManifest, name: "Slub Code", short_name: "Slub" }),
  );
  await NodeFSP.writeFile(NodePath.join(outDir, WEB_STAMP_FILE), JSON.stringify(stamp));
}
