import slubPackage from "../package.json" with { type: "json" };

// Slub releases move independently of the pinned upstream desktop version.
export const slubVersion = slubPackage.version;

/** Refuse to label a stale app as a new release, even when package-path.txt still points to it. */
export function verifyReleaseIdentity(
  commit: string,
  metadata: { version?: string; t3codeCommitHash?: string },
  stamp: { commit?: string },
  info: { CFBundleShortVersionString?: string; CFBundleVersion?: string },
) {
  if (
    !/^[a-f0-9]{40}$/.test(commit) ||
    metadata.version !== slubVersion ||
    metadata.t3codeCommitHash !== commit ||
    stamp.commit !== commit ||
    info.CFBundleShortVersionString !== slubVersion ||
    info.CFBundleVersion !== slubVersion
  ) {
    throw new Error("Slub app version or commit mismatch. Run bun run package before release.");
  }
  return slubVersion;
}
