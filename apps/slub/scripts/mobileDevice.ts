// @effect-diagnostics nodeBuiltinImport:off -- Local Xcode/devicectl tooling; runs outside an Effect runtime.
// `bun apps/slub/scripts/mobile.ts device`: development-signed Release archive installed straight
// onto a paired iPhone with devicectl. No export and no upload: this Mac has no "iOS Distribution"
// certificate, but the archive's app is signed "Apple Development" with a profile that lists the
// phone, so it installs as is. The pure helpers below are tested in tests/mobileDevice.test.ts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";

export const bundleId = "ca.mattmurphy.slub.code";
export const noPhoneMessage =
  "No iPhone is available. Connect your iPhone (cable or the same Wi-Fi), unlock it, then run this again.";

export interface PhysicalDevice {
  udid: string;
  name: string;
  state: "connected" | "available" | "unavailable";
}

/** Physical iOS devices from `xcrun devicectl list devices --json-output`. */
export function parseDevices(json: unknown): PhysicalDevice[] {
  const devices = (json as { result?: { devices?: unknown[] } })?.result?.devices ?? [];
  return devices.flatMap((raw) => {
    const device = raw as {
      hardwareProperties?: { udid?: string; reality?: string; platform?: string };
      deviceProperties?: { name?: string };
      connectionProperties?: { pairingState?: string; tunnelState?: string; transportType?: string };
    };
    const hardware = device.hardwareProperties ?? {};
    if (hardware.reality !== "physical" || hardware.platform !== "iOS" || !hardware.udid) return [];
    const connection = device.connectionProperties ?? {};
    // devicectl's table says "connected" with a live tunnel and "available (paired)" when the phone
    // is reachable over a transport but idle; anything else cannot take an install.
    const state =
      connection.pairingState !== "paired"
        ? "unavailable"
        : connection.tunnelState === "connected"
          ? "connected"
          : connection.transportType
            ? "available"
            : "unavailable";
    return [{ udid: hardware.udid, name: device.deviceProperties?.name ?? hardware.udid, state }];
  });
}

/** The `--udid` device if given, else the single reachable iPhone; throws a plain message otherwise. */
export function pickDevice(devices: PhysicalDevice[], udid?: string): PhysicalDevice {
  const usable = devices.filter((device) => device.state !== "unavailable");
  if (udid) {
    const match = usable.find((device) => device.udid === udid);
    if (!match) throw new Error(noPhoneMessage);
    return match;
  }
  if (usable.length === 0) throw new Error(noPhoneMessage);
  if (usable.length > 1) {
    throw new Error(
      `More than one iPhone is available; pass --udid with one of: ${usable.map((d) => `${d.udid} (${d.name})`).join(", ")}`,
    );
  }
  return usable[0]!;
}

/** UTC `yyyyMMddHHmm`: grows every minute, so each install is newer than the last. */
export function buildNumberFor(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`
  );
}

export function isBuildNumber(value: string): boolean {
  return /^\d{1,18}$/.test(value);
}

/** Problems with the archived app before it goes near the phone; empty when it is fine to install. */
export function archivedAppProblems(options: {
  bundleVersion: string | undefined;
  expectedBuild: string;
  signatureOk: boolean;
  signatureError?: string | undefined;
  provisionedDevices: string[] | undefined;
  udid: string;
}): string[] {
  const problems: string[] = [];
  if (options.bundleVersion !== options.expectedBuild) {
    problems.push(
      `The archived app has build ${options.bundleVersion ?? "(none)"}, expected ${options.expectedBuild}.`,
    );
  }
  if (!options.signatureOk) {
    problems.push(`The archived app's code signature does not verify: ${options.signatureError ?? "unknown error"}`);
  }
  if (!options.provisionedDevices?.includes(options.udid)) {
    problems.push(
      `The app's provisioning profile does not include this iPhone (${options.udid}); ` +
        "register it in the Apple Developer account and rebuild.",
    );
  }
  return problems;
}

/** Version and build of the installed app from `devicectl device info apps --json-output`. */
export function installedApp(json: unknown): { version: string; build: string } | null {
  const apps = (json as { result?: { apps?: { bundleIdentifier?: string; version?: string; bundleVersion?: string }[] } })
    ?.result?.apps;
  const app = apps?.find((entry) => entry.bundleIdentifier === bundleId);
  return app?.bundleVersion ? { version: app.version ?? "?", build: app.bundleVersion } : null;
}

const devicectl = (args: string[], jsonPath: string) => {
  NodeFS.mkdirSync(NodePath.dirname(jsonPath), { recursive: true });
  const result = NodeChildProcess.spawnSync("xcrun", ["devicectl", ...args, "--json-output", jsonPath, "--quiet"], {
    encoding: "utf8",
    timeout: 300_000,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.status !== 0) {
    const error = output.split("\n").find((line) => /error|failed|unable|locked/i.test(line)) ?? output;
    throw new Error(`devicectl ${args.slice(0, 3).join(" ")} failed: ${error || `exit ${result.status}`}`);
  }
  return JSON.parse(NodeFS.readFileSync(jsonPath, "utf8")) as unknown;
};

export function findPhone(workDir: string, udid?: string): PhysicalDevice {
  return pickDevice(parseDevices(devicectl(["list", "devices"], NodePath.join(workDir, "devices.json"))), udid);
}

/** Reads the archived app's build, signature and profile; throws with every problem found. */
export function checkArchivedApp(app: string, expectedBuild: string, udid: string, workDir: string) {
  const plutil = (args: string[]) => NodeChildProcess.spawnSync("plutil", args, { encoding: "utf8" });
  const version = plutil(["-extract", "CFBundleVersion", "raw", "-o", "-", NodePath.join(app, "Info.plist")]);
  const codesign = NodeChildProcess.spawnSync("codesign", ["--verify", "--deep", "--strict", app], {
    encoding: "utf8",
  });
  const decoded = NodePath.join(workDir, "embedded-profile.plist");
  const cms = NodeChildProcess.spawnSync(
    "security",
    ["cms", "-D", "-i", NodePath.join(app, "embedded.mobileprovision"), "-o", decoded],
    { encoding: "utf8" },
  );
  let provisionedDevices: string[] | undefined;
  if (cms.status === 0) {
    const devices = plutil(["-extract", "ProvisionedDevices", "json", "-o", "-", decoded]);
    if (devices.status === 0) provisionedDevices = JSON.parse(devices.stdout) as string[];
  }
  const problems = archivedAppProblems({
    bundleVersion: version.status === 0 ? version.stdout.trim() : undefined,
    expectedBuild,
    signatureOk: codesign.status === 0,
    signatureError: codesign.stderr.trim().split("\n").pop(),
    provisionedDevices,
    udid,
  });
  if (problems.length > 0) throw new Error(problems.join("\n"));
  console.log(`Archived app checked: build ${expectedBuild}, signature valid, profile includes ${udid}`);
}

/** Installs, retrying once after 60 s (locked or briefly unreachable phone), then reads the build back. */
export async function installAndVerify(app: string, device: PhysicalDevice, expectedBuild: string, workDir: string) {
  const install = () =>
    devicectl(
      ["device", "install", "app", "--device", device.udid, "--timeout", "240", app],
      NodePath.join(workDir, "install.json"),
    );
  try {
    install();
  } catch (error) {
    console.error(`${(error as Error).message}\nTrying once more in 60 s (unlock the iPhone if it is locked).`);
    await new Promise((resolve) => setTimeout(resolve, 60_000));
    install();
  }
  const installed = installedApp(
    devicectl(
      ["device", "info", "apps", "--device", device.udid, "--filter", `bundleIdentifier == '${bundleId}'`],
      NodePath.join(workDir, "installed-apps.json"),
    ),
  );
  if (installed?.build !== expectedBuild) {
    throw new Error(`The iPhone reports build ${installed?.build ?? "(not installed)"}, expected ${expectedBuild}.`);
  }
  console.log(`Installed Slub Code ${installed.version} (${installed.build}) on ${device.name}`);
}
