// @effect-diagnostics nodeBuiltinImport:off -- Local Xcode release tooling; no deployment on prebuild.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { loadSlubPublicEnvironment, readRelayEnv } from "./relayEnv.ts";
import { stageUpstream } from "./stageUpstream.ts";
import { slub } from "./paths.ts";

const action = process.argv[2] ?? "prebuild";
if (
  ![
    "prebuild",
    "archive",
    "upload",
    "testflight",
    "metro",
    "embed",
    "simulator",
    "device",
  ].includes(action)
)
  throw new Error("Use prebuild, archive, upload, testflight, metro, embed, simulator or device");
if (action === "metro" || action === "embed" || action === "simulator") {
  // Node-run, worker-capped Metro, a one-shot release bundle, or a Release simulator build, each
  // under a memory watchdog that only touches the processes it started.
  if (action === "embed") process.argv.push("--embed");
  if (action === "simulator") process.argv.push("--simulator");
  await (await import("./mobileMetro.ts")).startMobileMetro();
  process.exit(process.exitCode ?? 0);
}
if (action === "upload" || action === "testflight") {
  // Release rules: ai-os .rules/release_policy.md decides whether this may go out.
  const commit = NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: slub,
    encoding: "utf8",
  }).trim();
  const home = process.env.HOME!;
  const gate = NodeChildProcess.spawnSync(
    NodePath.join(home, ".bun/bin/bun"),
    [
      NodePath.join(home, "projects/ai-os/scripts/release/ship.ts"),
      "may-upload",
      "slub-code",
      "--commit",
      commit,
    ],
    { stdio: "inherit" },
  );
  if (gate.status !== 0) process.exit(4);
}
const values = readRelayEnv();
if (process.argv.includes("--fixture")) {
  if (action !== "prebuild") throw new Error("Fixtures are only allowed for prebuild");
  Object.assign(values, {
    SLUB_RELAY_URL: "https://relay.slub.cc",
    SLUB_CLERK_PUBLISHABLE_KEY: "pk_test_Y2xlcmsuZXhhbXBsZS5jb20k",
    SLUB_CLERK_JWT_TEMPLATE: "slub-relay",
    SLUB_CLERK_CLI_OAUTH_CLIENT_ID: "fixture-client",
  });
}
const run = (command: string, args: string[], cwd: string) => {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    // Xcode's IPA export breaks on Homebrew rsync 3.x ("Copy failed"); it needs the system one.
    env:
      command === "xcodebuild"
        ? { ...process.env, PATH: `/usr/bin:${process.env.PATH ?? ""}` }
        : process.env,
  });
  if (result.error || result.status !== 0) throw new Error(`${command} failed (see output above)`);
};
const flag = (name: string) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const release = NodePath.join(slub, "release/ios");
const authFlags = () => {
  for (const name of ["SLUB_ASC_KEY_PATH", "SLUB_ASC_KEY_ID", "SLUB_ASC_ISSUER_ID"]) {
    if (!values[name]) throw new Error(`Set ${name} in apps/slub/relay/.env`);
  }
  return [
    "-authenticationKeyPath",
    values.SLUB_ASC_KEY_PATH!,
    "-authenticationKeyID",
    values.SLUB_ASC_KEY_ID!,
    "-authenticationKeyIssuerID",
    values.SLUB_ASC_ISSUER_ID!,
  ];
};
// One upload of the exported IPA. `testflight` runs it right after its own archive and export.
function uploadIpa() {
  authFlags();
  const ipa = NodeFS.readdirSync(release).filter((file) => file.endsWith(".ipa"));
  if (ipa.length !== 1) throw new Error("Expected exactly one exported .ipa in release/ios");
  const keys = NodePath.join(slub, "tmp/asc-keys");
  NodeFS.mkdirSync(keys, { recursive: true, mode: 0o700 });
  NodeFS.copyFileSync(
    values.SLUB_ASC_KEY_PATH!,
    NodePath.join(keys, `AuthKey_${values.SLUB_ASC_KEY_ID}.p8`),
  );
  NodeFS.chmodSync(NodePath.join(keys, `AuthKey_${values.SLUB_ASC_KEY_ID}.p8`), 0o600);
  process.env.API_PRIVATE_KEYS_DIR = keys;
  try {
    run(
      "xcrun",
      [
        "altool",
        "--upload-app",
        "--type",
        "ios",
        "--file",
        NodePath.join(release, ipa[0]!),
        "--apiKey",
        values.SLUB_ASC_KEY_ID!,
        "--apiIssuer",
        values.SLUB_ASC_ISSUER_ID!,
      ],
      slub,
    );
  } finally {
    // A copied signing key must not linger, least of all in the Trash: delete it.
    NodeFS.rmSync(keys, { recursive: true, force: true });
  }
}
if (action === "upload") {
  uploadIpa();
} else {
  // `device`: check the phone, the build slot and the signing key before the long build.
  const deviceDir = NodePath.join(slub, "tmp/device-build");
  const device =
    action === "device"
      ? await import("./mobileDevice.ts").then((m) => m.findPhone(deviceDir, flag("--udid")))
      : undefined;
  if (device) {
    const { buildNumberFor, isBuildNumber } = await import("./mobileDevice.ts");
    const { otherSlubXcodebuilds } = await import("./mobileMetro.ts");
    console.log(`Target: ${device.name} (${device.udid}, ${device.state})`);
    const others = otherSlubXcodebuilds();
    if (others.length > 0) {
      throw new Error(
        `Another SlubCode xcodebuild is running; wait for it (two builds at once can exhaust memory):\n${others.join("\n")}`,
      );
    }
    authFlags();
    const build = flag("--build-number") ?? buildNumberFor(new Date());
    if (!isBuildNumber(build)) throw new Error(`--build-number must be digits only, got ${build}`);
    values.SLUB_IOS_BUILD_NUMBER = build;
  }
  if (action === "testflight") {
    // Archive, export and upload in one go; the build number is UTC time, so it always rises.
    const { buildNumberFor, isBuildNumber } = await import("./mobileDevice.ts");
    const { otherSlubXcodebuilds } = await import("./mobileMetro.ts");
    const others = otherSlubXcodebuilds();
    if (others.length > 0) {
      throw new Error(
        `Another SlubCode xcodebuild is running; wait for it (two builds at once can exhaust memory):\n${others.join("\n")}`,
      );
    }
    authFlags();
    const build = flag("--build-number") ?? buildNumberFor(new Date());
    if (!isBuildNumber(build)) throw new Error(`--build-number must be digits only, got ${build}`);
    values.SLUB_IOS_BUILD_NUMBER = build;
    console.log(`TestFlight build number ${build}`);
  }
  loadSlubPublicEnvironment(values);
  process.env.SLUB_IOS_BUILD_NUMBER = values.SLUB_IOS_BUILD_NUMBER || "1";
  // Assign once, before Expo evaluates both the native plist and the JS manifest.
  if (device || action === "archive" || action === "testflight") {
    const kit = process.env.HUD_KIT ?? NodePath.resolve(slub, "../../../hud-kit");
    const name = NodeChildProcess.execFileSync(
      "python3",
      [NodePath.join(kit, "selfupdate/build_name.py"), "label"],
      { encoding: "utf8" },
    ).trim();
    process.env.SLUB_BUILD_NAME = name;
    console.log(`Slub Code iOS build ${name}`);
  }
  process.env.EXPO_NO_GIT_STATUS = "1";
  process.env.EXPO_NO_DOTENV = "1";
  const mobile = stageUpstream("mobile");
  run(
    "bun",
    [
      NodePath.join(mobile, "node_modules/expo/bin/cli"),
      "prebuild",
      "--platform",
      "ios",
      "--no-install",
    ],
    mobile,
  );
  const ios = NodePath.join(mobile, "ios");
  const project = NodeFS.readdirSync(ios).find((name) => name.endsWith(".xcodeproj"));
  if (!project) throw new Error("Prebuild did not produce an Xcode project");
  const scheme = project.slice(0, -".xcodeproj".length);
  const pbx = NodeFS.readFileSync(NodePath.join(ios, project, "project.pbxproj"), "utf8");
  const plist = NodeFS.readFileSync(NodePath.join(ios, scheme, "Info.plist"), "utf8");
  const entitlements = NodeFS.readFileSync(
    NodePath.join(ios, scheme, `${scheme}.entitlements`),
    "utf8",
  );
  if (
    !pbx.includes("ca.mattmurphy.slub.code") ||
    !pbx.includes("457ZKWNUB2") ||
    !plist.includes("Slub Code") ||
    !plist.includes("slubcode") ||
    !entitlements.includes("production") ||
    !entitlements.includes("aps-environment")
  ) {
    throw new Error("Slub iOS identity/push verification failed");
  }
  if (
    /t3\.codes|application-groups|associated-domains|applesignin/.test(plist + entitlements) ||
    /NSSupportsLiveActivities/.test(plist) ||
    /productType = "com.apple.product-type.app-extension"/.test(pbx)
  ) {
    throw new Error("Unexpected associated domain or extension capability in Slub iOS project");
  }
  console.log(
    "Verified Slub Code iOS identity, team, production push and absence of extensions/T3 domains",
  );
  const { sourceRevision, stageRevisionFile } = await import("./mobileMetro.ts");
  NodeFS.writeFileSync(NodePath.join(mobile, stageRevisionFile), `${sourceRevision()}\n`);
  if (action === "archive" || action === "testflight") {
    const auth = authFlags();
    run("pod", ["install"], ios);
    const build = process.env.SLUB_IOS_BUILD_NUMBER;
    run(
      "/usr/libexec/PlistBuddy",
      ["-c", `Set :CFBundleVersion ${build}`, NodePath.join(scheme, "Info.plist")],
      ios,
    );
    // Rebuildable output; a stale IPA would make `upload` ambiguous or send the old build.
    NodeFS.rmSync(release, { recursive: true, force: true });
    NodeFS.mkdirSync(release, { recursive: true });
    const archive = NodePath.join(release, "SlubCode.xcarchive");
    run(
      "xcodebuild",
      [
        "-workspace",
        `${scheme}.xcworkspace`,
        "-scheme",
        scheme,
        "-configuration",
        "Release",
        "-destination",
        "generic/platform=iOS",
        "-archivePath",
        archive,
        "-allowProvisioningUpdates",
        ...auth,
        "DEVELOPMENT_TEAM=457ZKWNUB2",
        "CODE_SIGN_STYLE=Automatic",
        `CURRENT_PROJECT_VERSION=${build}`,
        "archive",
      ],
      ios,
    );
    const options = NodePath.join(release, "ExportOptions.plist");
    NodeFS.writeFileSync(
      options,
      '<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>teamID</key><string>457ZKWNUB2</string><key>signingStyle</key><string>automatic</string><key>uploadSymbols</key><true/></dict></plist>',
    );
    run(
      "xcodebuild",
      [
        "-exportArchive",
        "-archivePath",
        archive,
        "-exportPath",
        release,
        "-exportOptionsPlist",
        options,
        "-allowProvisioningUpdates",
        ...auth,
      ],
      ios,
    );
    if (action === "testflight") {
      uploadIpa();
      console.log(
        `Uploaded Slub Code ${process.env.SLUB_BUILD_NAME} (build ${build}) to TestFlight. ` +
          "Apple processes it next; the Internal group gets every build automatically.",
      );
    }
  }
  if (device) {
    const build = process.env.SLUB_IOS_BUILD_NUMBER!;
    const { checkArchivedApp, installAndVerify } = await import("./mobileDevice.ts");
    const { bundlerCommand, runWatched } = await import("./mobileMetro.ts");
    run("pod", ["install"], ios);
    // Prebuild already wrote it from SLUB_IOS_BUILD_NUMBER; set it again so the plist cannot lag.
    run(
      "/usr/libexec/PlistBuddy",
      ["-c", `Set :CFBundleVersion ${build}`, NodePath.join(scheme, "Info.plist")],
      ios,
    );
    const archive = NodePath.join(deviceDir, "SlubCode.xcarchive");
    // The previous archive is rebuilt below; delete it rather than parking it in the Trash.
    NodeFS.rmSync(archive, { recursive: true, force: true });
    const limitGb = Number(flag("--limit-gb") ?? "6");
    const logPath = NodePath.join(deviceDir, "archive-rss.log");
    console.log(
      `Release archive for ${device.name}, build ${build}, bundler watchdog at ${limitGb} GB, RSS log ${logPath}`,
    );
    const started = Date.now();
    const code = await runWatched({
      command: "xcodebuild",
      args: [
        "-workspace",
        `${scheme}.xcworkspace`,
        "-scheme",
        scheme,
        "-configuration",
        "Release",
        "-destination",
        "generic/platform=iOS",
        "-archivePath",
        archive,
        "-derivedDataPath",
        NodePath.resolve(slub, "../../build/ios"),
        "-jobs",
        flag("--jobs") ?? "4",
        "-allowProvisioningUpdates",
        ...authFlags(),
        "DEVELOPMENT_TEAM=457ZKWNUB2",
        "CODE_SIGN_STYLE=Automatic",
        `CURRENT_PROJECT_VERSION=${build}`,
        "archive",
      ],
      cwd: ios,
      env: {
        ...process.env,
        // Xcode's tooling breaks on Homebrew rsync 3.x; it needs the system one.
        PATH: `/usr/bin:${process.env.PATH ?? ""}`,
        NODE_OPTIONS: "--max-old-space-size=6144",
        SLUB_IOS_BUILD_NUMBER: build,
        EXPO_NO_GIT_STATUS: "1",
        EXPO_NO_DOTENV: "1",
      },
      limitBytes: limitGb * 1024 ** 3,
      logPath,
      intervalMs: 1000,
      match: bundlerCommand,
      outputLogPath: NodePath.join(deviceDir, "archive-output.log"),
    });
    console.log(
      `xcodebuild archive exited ${code} after ${((Date.now() - started) / 60_000).toFixed(1)} min`,
    );
    if (code !== 0)
      throw new Error(
        `xcodebuild archive failed (exit ${code}); see ${NodePath.join(deviceDir, "archive-output.log")}`,
      );
    const app = NodePath.join(archive, "Products/Applications/SlubCode.app");
    const archivedName = NodeChildProcess.execFileSync(
      "plutil",
      ["-extract", "BuildName", "raw", NodePath.join(app, "Info.plist")],
      { encoding: "utf8" },
    ).trim();
    if (archivedName !== process.env.SLUB_BUILD_NAME)
      throw new Error("Archived build label mismatch");
    checkArchivedApp(app, build, device.udid, deviceDir);
    await installAndVerify(app, device, build, deviceDir);
  }
}
