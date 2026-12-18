// @effect-diagnostics nodeBuiltinImport:off -- Local macOS packaging, without changing upstream's release pipeline.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import { selectDesktopRuntimeExternalDependencies } from "../../../scripts/lib/desktop-external-packages.ts";
import { selectCliRuntimeExternalDependencies } from "../../../scripts/lib/cli-external-packages.ts";
import { app, repo, slub } from "./paths.ts";
import { WEB_STAMP_FILE } from "../webLane.ts";
import { slubVersion } from "./releaseIdentity.ts";

// oxlint-disable-next-line t3code/no-global-process-runtime -- The local packager needs macOS signing tools.
if (process.platform !== "darwin") throw new Error("Slub currently packages macOS only");
// Packaging only copies dist/app, so a build from an older commit (or before uncommitted code edits)
// would ship silently. On 2026-12-05 three installs in a row shipped a 3:57 pm build this way.
function builtFrom(): string | undefined {
  try {
    return JSON.parse(
      NodeFS.readFileSync(NodePath.resolve(app, "apps/server/dist/client", WEB_STAMP_FILE), "utf8"),
    ).commit;
  } catch {
    return undefined;
  }
}
const git = (...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const uncommittedCode = git("status", "--porcelain", "--untracked-files=no")
  .split("\n")
  .filter((line) => line && !line.endsWith(".md"));
const head = git("rev-parse", "HEAD");
const built = builtFrom();
if (built !== head || uncommittedCode.length > 0) {
  console.log(
    built !== head
      ? `dist/app was built from ${built?.slice(0, 10) ?? "nothing"}, not ${head.slice(0, 10)}: rebuilding first.`
      : "Uncommitted code changes may be missing from dist/app: rebuilding first.",
  );
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [NodePath.resolve(slub, "scripts/build.ts")],
    { stdio: "inherit", cwd: slub },
  );
  if (result.status !== 0) throw new Error("Build failed, so nothing was packaged");
}

const requireDesktop = NodeModule.createRequire(
  NodePath.resolve(repo, "apps/desktop/package.json"),
);
const executable = requireDesktop("electron") as string;
const output = NodePath.resolve(slub, `release/${Date.now()}/Slub Code.app`);
await NodeFSP.mkdir(NodePath.dirname(output), { recursive: true });
function command(cmd: string, args: string[]) {
  const result = NodeChildProcess.spawnSync(cmd, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${cmd} failed`);
}
command("cp", ["-cR", NodePath.resolve(executable, "../../.."), output]);
const resources = NodePath.resolve(output, "Contents/Resources");
const destination = NodePath.resolve(resources, "app");
await NodeFSP.cp(app, destination, {
  recursive: true,
  // Source maps include development sources and local paths. Keep them in dist only.
  filter: (path) => NodePath.basename(path) !== "node_modules" && !path.endsWith(".map"),
});
await NodeFSP.cp(
  NodePath.resolve(slub, "dist/resources/apple-speech"),
  NodePath.resolve(resources, "apple-speech"),
  {
    recursive: true,
  },
);
await NodeFSP.cp(
  NodePath.resolve(slub, "assets/icon.png"),
  NodePath.resolve(resources, "icon.png"),
);

// Preserve pnpm's exact installed dependency graph, including native platform packages.
const installed = new Map<string, string>();
async function packageRoot(name: string, from: ReturnType<typeof NodeModule.createRequire>) {
  try {
    return NodePath.dirname(from.resolve(`${name}/package.json`));
  } catch {}
  let path = NodePath.dirname(from.resolve(name));
  while (true) {
    try {
      if (
        JSON.parse(await NodeFSP.readFile(NodePath.resolve(path, "package.json"), "utf8")).name ===
        name
      )
        return path;
    } catch {}
    const parent = NodePath.dirname(path);
    if (parent === path) throw new Error(`Cannot find package root for ${name}`);
    path = parent;
  }
}
async function install(
  name: string,
  from: ReturnType<typeof NodeModule.createRequire>,
  targetModules: string,
) {
  const source = await NodeFSP.realpath(await packageRoot(name, from));
  let target = installed.get(source);
  if (!target) {
    target = NodePath.resolve(destination, "node_modules/.slub", `package-${installed.size}`);
    installed.set(source, target);
    await NodeFSP.cp(source, target, {
      recursive: true,
      filter: (path) => NodePath.basename(path) !== "node_modules",
    });
    const manifest = JSON.parse(
      await NodeFSP.readFile(NodePath.resolve(source, "package.json"), "utf8"),
    );
    const sourceRequire = NodeModule.createRequire(NodePath.resolve(source, "package.json"));
    for (const dependency of Object.keys(manifest.dependencies ?? {}))
      await install(dependency, sourceRequire, NodePath.resolve(target, "node_modules"));
    for (const dependency of Object.keys(manifest.optionalDependencies ?? {})) {
      try {
        await packageRoot(dependency, sourceRequire);
      } catch {
        continue;
      }
      await install(dependency, sourceRequire, NodePath.resolve(target, "node_modules"));
    }
  }
  const link = NodePath.resolve(targetModules, name);
  await NodeFSP.mkdir(NodePath.dirname(link), { recursive: true });
  try {
    await NodeFSP.access(link);
  } catch {
    await NodeFSP.symlink(NodePath.relative(NodePath.dirname(link), target), link, "dir");
  }
}
for (const [name, select] of [
  ["desktop", selectDesktopRuntimeExternalDependencies],
  ["server", selectCliRuntimeExternalDependencies],
] as const) {
  const manifestPath = NodePath.resolve(repo, `apps/${name}/package.json`);
  const manifest = JSON.parse(await NodeFSP.readFile(manifestPath, "utf8"));
  const from = NodeModule.createRequire(manifestPath);
  for (const dependency of Object.keys(select(manifest.dependencies)))
    await install(dependency, from, NodePath.resolve(destination, `apps/${name}/node_modules`));
}
const helpers = NodePath.resolve(output, "Contents/Helpers");
await NodeFSP.mkdir(helpers, { recursive: true });
command("swiftc", [
  NodePath.resolve(slub, "scripts/Presence.swift"),
  "-O",
  "-o",
  NodePath.join(helpers, "SlubPresence"),
]);
const info = NodePath.resolve(output, "Contents/Info.plist");
const { stamp } = JSON.parse(
  await NodeFSP.readFile(
    NodePath.resolve(destination, "apps/server/dist/client", WEB_STAMP_FILE),
    "utf8",
  ),
);
if (!/^[A-Z][a-z]{1,6}-[0-9]{12}$/.test(stamp)) throw new Error("Missing Slub build label");
command("/usr/libexec/PlistBuddy", ["-c", `Add :BuildName string ${stamp}`, info]);
// Hardened-runtime builds need a reason string for each privacy prompt a child process can raise.
for (const [key, value] of Object.entries({
  NSAppleEventsUsageDescription:
    "Slub Code lets commands run by terminals and coding agents control other apps.",
  NSCameraUsageDescription: "Commands run by terminals and coding agents may use the camera.",
  NSSpeechRecognitionUsageDescription:
    "Slub Code transcribes your dictation on this Mac when you choose Apple Speech.",
}))
  NodeChildProcess.spawnSync("/usr/libexec/PlistBuddy", [
    "-c",
    `Add :${key} string ${value}`,
    info,
  ]);
for (const [key, value] of Object.entries({
  CFBundleIdentifier: "ca.mattmurphy.slub",
  CFBundleDisplayName: "Slub Code",
  CFBundleName: "Slub Code",
  CFBundleExecutable: "Slub",
  CFBundleIconFile: "slub.icns",
  NSMicrophoneUsageDescription: "Slub uses the microphone when you start dictation.",
  CFBundleShortVersionString: slubVersion,
  CFBundleVersion: slubVersion,
}))
  command("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${value}`, info]);
// Claim t3code:// (sign-in callbacks, so the old T3 Code app stays asleep) and Slub's own slubcode://.
command("/usr/libexec/PlistBuddy", ["-c", "Add :SlubLauncherComposer bool true", info]);
command("/usr/libexec/PlistBuddy", [
  "-c",
  "Add :CFBundleURLTypes array",
  "-c",
  "Add :CFBundleURLTypes:0 dict",
  "-c",
  "Add :CFBundleURLTypes:0:CFBundleURLName string Slub Code",
  "-c",
  "Add :CFBundleURLTypes:0:CFBundleURLSchemes array",
  "-c",
  "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string t3code",
  "-c",
  "Add :CFBundleURLTypes:0:CFBundleURLSchemes:1 string slubcode",
  info,
]);
await NodeFSP.rename(
  NodePath.resolve(output, "Contents/MacOS/Electron"),
  NodePath.resolve(output, "Contents/MacOS/Slub"),
);
const iconset = NodePath.resolve(slub, "tmp/slub.iconset");
await NodeFSP.mkdir(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    command("sips", [
      "-z",
      String(size * scale),
      String(size * scale),
      // Icons this small use the simpler master: the stamp texture turns to static below 64 px.
      NodePath.resolve(slub, size * scale <= 64 ? "assets/icon-small.png" : "assets/icon.png"),
      "--out",
      NodePath.resolve(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`),
    ]);
  }
}
command("iconutil", ["-c", "icns", iconset, "-o", NodePath.resolve(resources, "slub.icns")]);
// Sign with a real certificate when one is installed, so firewalls like Little Snitch and macOS
// privacy prompts recognise every rebuild as the same app. Ad-hoc signing changes identity each build.
const identities = NodeChildProcess.execFileSync(
  "security",
  ["find-identity", "-v", "-p", "codesigning"],
  {
    encoding: "utf8",
  },
);
const signingIdentity =
  process.env.SLUB_SIGN_IDENTITY ??
  // Developer ID first: only it can be notarized for other people's Macs.
  identities.match(/"(Developer ID Application: [^"]+)"/)?.[1] ??
  identities.match(/"(Apple Development: [^"]+)"/)?.[1] ??
  "-";
if (signingIdentity.startsWith("Developer ID Application")) {
  // Notarization needs every Mach-O signed inside-out with the hardened runtime and a timestamp;
  // `--deep` skips loose binaries such as native add-ons under Resources/app/node_modules.
  const entitlements = NodePath.resolve(slub, "assets/entitlements.mac.plist");
  const sign = (path: string, withEntitlements: boolean) =>
    command("codesign", [
      "--force",
      "--timestamp",
      "--options",
      "runtime",
      ...(withEntitlements ? ["--entitlements", entitlements] : []),
      "--sign",
      signingIdentity,
      path,
    ]);
  const depth = (path: string) => path.split("/").length;
  const files = NodeChildProcess.execFileSync("find", [output, "-type", "f"], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
    .split("\n")
    .filter(Boolean);
  const machO = files.filter((path) => {
    const fd = NodeChildProcess.spawnSync("head", ["-c", "4", path]).stdout;
    const magic = fd.length === 4 ? fd.readUInt32BE(0) : 0;
    return [0xcffaedfe, 0xcefaedfe, 0xfeedfacf, 0xfeedface, 0xcafebabe, 0xbebafeca].includes(magic);
  });
  // Bundles' main executables are signed with their bundle, not on their own.
  const bundles = NodeChildProcess.execFileSync(
    "find",
    [output, "-type", "d", "(", "-name", "*.app", "-o", "-name", "*.framework", ")"],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter((path) => path && path !== output);
  const isBundleMain = (path: string) =>
    bundles.some(
      (bundle) =>
        path === `${bundle}/Contents/MacOS/${NodePath.basename(bundle, ".app")}` ||
        (bundle.endsWith(".framework") &&
          path.startsWith(`${bundle}/Versions/`) &&
          NodePath.basename(path) === NodePath.basename(bundle, ".framework")),
    );
  for (const path of machO
    .filter(
      (file) => !isBundleMain(file) && file !== NodePath.resolve(output, "Contents/MacOS/Slub"),
    )
    .sort((a, b) => depth(b) - depth(a)))
    sign(path, true);
  for (const bundle of bundles.sort((a, b) => depth(b) - depth(a)))
    sign(bundle, bundle.endsWith(".app"));
  sign(output, true);
} else
  command("codesign", [
    "--force",
    "--deep",
    "--sign",
    signingIdentity,
    "--preserve-metadata=entitlements",
    output,
  ]);
command("codesign", ["--verify", "--deep", "--strict", output]);
await NodeFSP.writeFile(NodePath.resolve(slub, "dist/package-path.txt"), output + "\n");

// Older builds stay registered under the same app ID (Notification Center can show their stale
// icons), so unregister them, then delete them: never the Trash, which filled the disk (2026-12-17).
// The installed app is an APFS clone with its own data; switch-over.sh keeps the rollback copy.
const lsregister =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const releases = NodePath.resolve(slub, "release");
const running = NodeChildProcess.spawnSync("ps", ["-axo", "comm="], { encoding: "utf8" }).stdout;
for (const name of await NodeFSP.readdir(releases)) {
  const dir = NodePath.join(releases, name);
  // Only earlier timestamped packages; release/ios and other folders belong to other builds.
  if (dir === NodePath.dirname(output) || !/^\d+$/.test(name)) continue;
  // A package someone launched straight from release/ is left for the next run.
  if (running.includes(`${dir}/`)) continue;
  for (const bundle of [
    NodePath.join(dir, "Slub Code.app"),
    NodePath.join(dir, "dmg/Slub Code.app"),
  ])
    NodeChildProcess.spawnSync(lsregister, ["-u", bundle], { stdio: "ignore" });
  await NodeFSP.rm(dir, { recursive: true, force: true });
}
console.log(
  `Slub app signed with ${signingIdentity === "-" ? "ad-hoc signature" : signingIdentity}: ${output}`,
);
