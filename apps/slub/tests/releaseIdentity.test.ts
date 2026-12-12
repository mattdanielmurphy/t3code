import { expect, it } from "vite-plus/test";
import slubPackage from "../package.json" with { type: "json" };
import { verifyReleaseIdentity } from "../scripts/releaseIdentity";

const commit = "a".repeat(40);
const { version } = slubPackage;
const about = { version, t3codeCommitHash: commit };
const finder = { CFBundleShortVersionString: version, CFBundleVersion: version };

it("uses the Slub version for the DMG when About, Finder and the web stamp agree", () => {
  expect(verifyReleaseIdentity(commit, about, { commit }, finder)).toBe(version);
});

it("blocks missing or stale builds and either Finder version drifting from About", () => {
  for (const [metadata, stamp, info] of [
    [{ version }, { commit }, finder],
    [{ ...about, version: "0.1.12" }, { commit }, finder],
    [{ ...about, t3codeCommitHash: "b".repeat(40) }, { commit }, finder],
    [about, { commit: "b".repeat(40) }, finder],
    [about, { commit }, { ...finder, CFBundleShortVersionString: "0.1.12" }],
    [about, { commit }, { ...finder, CFBundleVersion: "0.1.12" }],
  ] as const) {
    expect(() => verifyReleaseIdentity(commit, metadata, stamp, info)).toThrow(/mismatch/);
  }
});
