// @effect-diagnostics nodeBuiltinImport:off -- Local macOS release tooling, outside an Effect runtime.
// Turns the last `bun run package` output into a notarized, stapled DMG anyone can open.
// Needs the Developer ID certificate in the login keychain and a notarytool keychain profile
// (default name "slub-notary"; set SLUB_NOTARY_PROFILE to change it).
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { repo, slub } from "./paths.ts";
import { buildCommit } from "./compatKey.ts";
import { verifyReleaseIdentity } from "./releaseIdentity.ts";
import { WEB_STAMP_FILE } from "../webLane.ts";

const profile = process.env.SLUB_NOTARY_PROFILE ?? "slub-notary";
const app = (
  await NodeFSP.readFile(NodePath.resolve(slub, "dist/package-path.txt"), "utf8")
).trim();

function run(cmd: string, args: string[]) {
  const result = NodeChildProcess.spawnSync(cmd, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${cmd} ${args[0] ?? ""} failed`);
}
// codesign prints signature details on stderr.
const authority = NodeChildProcess.spawnSync("codesign", ["-dvv", app], {
  encoding: "utf8",
}).stderr;
const identity = authority.match(/Authority=(Developer ID Application: [^\n]+)/)?.[1];
if (!identity)
  throw new Error(
    "The packaged app is not Developer ID signed; install the certificate and rerun bun run package",
  );

const contents = NodePath.join(app, "Contents");
const root = NodePath.join(contents, "Resources/app");
const version = verifyReleaseIdentity(
  buildCommit(repo),
  JSON.parse(await NodeFSP.readFile(NodePath.join(root, "package.json"), "utf8")),
  JSON.parse(
    await NodeFSP.readFile(NodePath.join(root, "apps/server/dist/client", WEB_STAMP_FILE), "utf8"),
  ),
  JSON.parse(
    NodeChildProcess.execFileSync(
      "plutil",
      ["-convert", "json", "-o", "-", NodePath.join(contents, "Info.plist")],
      { encoding: "utf8" },
    ),
  ),
);
const stage = NodePath.resolve(NodePath.dirname(app), "dmg");
await NodeFSP.rm(stage, { recursive: true, force: true });
await NodeFSP.mkdir(stage, { recursive: true });
run("ditto", [app, NodePath.resolve(stage, NodePath.basename(app))]);
await NodeFSP.symlink("/Applications", NodePath.resolve(stage, "Applications"));
const dmg = NodePath.resolve(NodePath.dirname(app), `Slub-Code-${version}.dmg`);
run("hdiutil", [
  "create",
  "-volname",
  `Slub Code ${version}`,
  "-srcfolder",
  stage,
  "-fs",
  "HFS+",
  "-format",
  "UDZO",
  "-ov",
  dmg,
]);
await NodeFSP.rm(stage, { recursive: true, force: true });
run("codesign", ["--force", "--timestamp", "--sign", identity, dmg]);
// Notarizing the DMG covers the app inside it; stapling lets it open offline on first launch.
run("xcrun", ["notarytool", "submit", dmg, "--keychain-profile", profile, "--wait"]);
run("xcrun", ["stapler", "staple", dmg]);
run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "-vv", dmg]);
await NodeFSP.writeFile(NodePath.resolve(slub, "dist/release-path.txt"), dmg + "\n");
console.log(`Notarized: ${dmg}`);
