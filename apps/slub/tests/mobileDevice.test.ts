import { describe, expect, it } from "vite-plus/test";
import {
  archivedAppProblems,
  buildNumberFor,
  installedApp,
  isBuildNumber,
  noPhoneMessage,
  parseDevices,
  pickDevice,
} from "../scripts/mobileDevice.ts";

const phone = "00008120-000624281180C01E";
// Trimmed from a real `xcrun devicectl list devices --json-output` on 2026-12-12.
const listing = (connection: Record<string, string>) => ({
  result: {
    devices: [
      {
        hardwareProperties: { udid: "SIM-1", reality: "simulated", platform: "iOS" },
        deviceProperties: { name: "iPhone 18 Pro" },
        connectionProperties: { pairingState: "paired", tunnelState: "connected", transportType: "sameMachine" },
      },
      {
        hardwareProperties: { udid: phone, reality: "physical", platform: "iOS" },
        deviceProperties: { name: "Matt’s iPhone 14 Pro Max" },
        connectionProperties: connection,
      },
    ],
  },
});

describe("parseDevices / pickDevice", () => {
  it("keeps only physical iPhones and reads an idle paired phone as available", () => {
    const devices = parseDevices(
      listing({ pairingState: "paired", tunnelState: "disconnected", transportType: "localNetwork" }),
    );
    expect(devices).toEqual([{ udid: phone, name: "Matt’s iPhone 14 Pro Max", state: "available" }]);
    expect(pickDevice(devices).udid).toBe(phone);
    expect(pickDevice(devices, phone).udid).toBe(phone);
  });

  it("reads a live tunnel as connected", () => {
    expect(parseDevices(listing({ pairingState: "paired", tunnelState: "connected", transportType: "wired" }))[0]?.state).toBe(
      "connected",
    );
  });

  it("refuses with the plain connect-and-unlock line when no phone can take an install", () => {
    const unreachable = parseDevices(listing({ pairingState: "paired", tunnelState: "unavailable" }));
    expect(unreachable[0]?.state).toBe("unavailable");
    expect(() => pickDevice(unreachable)).toThrow(noPhoneMessage);
    expect(() => pickDevice([])).toThrow(noPhoneMessage);
    expect(noPhoneMessage).toMatch(/Connect your iPhone.*unlock it/);
    const available = parseDevices(
      listing({ pairingState: "paired", tunnelState: "disconnected", transportType: "localNetwork" }),
    );
    expect(() => pickDevice(available, "SOME-OTHER-UDID")).toThrow(noPhoneMessage);
  });

  it("asks for --udid when two phones are available", () => {
    const two = [
      { udid: "A", name: "One", state: "available" as const },
      { udid: "B", name: "Two", state: "connected" as const },
    ];
    expect(() => pickDevice(two)).toThrow(/pass --udid/);
    expect(pickDevice(two, "B").name).toBe("Two");
  });
});

describe("buildNumberFor", () => {
  it("formats UTC yyyyMMddHHmm with zero padding", () => {
    expect(buildNumberFor(new Date("2026-12-11T17:59:30Z"))).toBe("202612111759");
    expect(buildNumberFor(new Date("2027-01-02T03:04:00Z"))).toBe("202701020304");
    expect(isBuildNumber("202612111759")).toBe(true);
    expect(isBuildNumber("2.4.0")).toBe(false);
    expect(isBuildNumber("")).toBe(false);
  });
});

describe("archivedAppProblems", () => {
  const good = {
    bundleVersion: "202612121200",
    expectedBuild: "202612121200",
    signatureOk: true,
    provisionedDevices: ["OTHER", phone],
    udid: phone,
  };

  it("passes a matching, signed app whose profile lists the phone", () => {
    expect(archivedAppProblems(good)).toEqual([]);
  });

  it("names each problem: wrong build, bad signature, phone missing from the profile", () => {
    expect(archivedAppProblems({ ...good, bundleVersion: "1" })).toEqual([
      "The archived app has build 1, expected 202612121200.",
    ]);
    expect(archivedAppProblems({ ...good, signatureOk: false, signatureError: "a sealed resource is missing" })[0]).toMatch(
      /does not verify: a sealed resource is missing/,
    );
    expect(archivedAppProblems({ ...good, provisionedDevices: ["OTHER"] })[0]).toMatch(/does not include this iPhone/);
    expect(archivedAppProblems({ ...good, provisionedDevices: undefined })).toHaveLength(1);
  });
});

describe("installedApp", () => {
  it("reads version and build of Slub Code from devicectl's app list", () => {
    const json = {
      result: {
        apps: [
          { bundleIdentifier: "com.example.other", version: "9", bundleVersion: "9" },
          { bundleIdentifier: "ca.mattmurphy.slub.code", version: "2.4.0", bundleVersion: "202612111759" },
        ],
      },
    };
    expect(installedApp(json)).toEqual({ version: "2.4.0", build: "202612111759" });
    expect(installedApp({ result: { apps: [] } })).toBeNull();
  });
});
