// @effect-diagnostics nodeBuiltinImport:off -- Build the static deployment directory locally.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { checkBuiltBranding } from "./branding.ts";
import { buildCommit, buildStamp } from "./compatKey.ts";
import { repo, slub } from "./paths.ts";
import { readRelayEnv } from "./relayEnv.ts";
import { buildWebClient } from "./webClient.ts";

const production = process.argv.includes("--production");
if (production && !readRelayEnv().SLUB_CLERK_PUBLISHABLE_KEY?.startsWith("pk_live_")) {
  throw new Error("The production web deployment requires the Slub Clerk production instance.");
}

const target = production ? "hosted-web-production" : "hosted-web";
const output = NodePath.join(slub, "tmp", target, ".vercel/output");
const assets = NodePath.join(output, "static");

await buildWebClient(
  assets,
  { stamp: buildStamp(repo), commit: buildCommit(repo), key: "hosted" },
  { hosted: true },
);
// The upstream mobile app claims its own HTTPS links. Slub uses a dedicated native scheme.
await NodeFSP.rename(
  NodePath.join(assets, ".well-known"),
  NodePath.join(NodeOS.homedir(), ".Trash", `slub-hosted-associations-${Date.now()}`),
);
await NodeFSP.copyFile(
  NodePath.join(slub, "hosted/privacy-policy.html"),
  NodePath.join(assets, "privacy-policy.html"),
);
await NodeFSP.copyFile(NodePath.join(repo, "LICENSE"), NodePath.join(assets, "LICENSE.txt"));
await NodeFSP.writeFile(
  NodePath.join(output, "config.json"),
  JSON.stringify({
    version: 3,
    routes: [
      {
        src: "/(.*)",
        headers: { "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" },
        continue: true,
      },
      { src: "/privacy-policy/?", dest: "/privacy-policy.html" },
      { handle: "filesystem" },
      { src: "/(.*)", dest: "/index.html" },
    ],
  }),
);

checkBuiltBranding(assets);
