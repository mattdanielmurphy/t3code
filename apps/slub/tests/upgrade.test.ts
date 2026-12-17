import { expect, it } from "vite-plus/test";
import {
  blockedOverrides,
  verifyOriginPin,
  changedOverrides,
  newestStable,
  reviewReport,
  checkCandidate,
  resolveStable,
  reviewedManifest,
} from "../scripts/upgrade";
import manifest from "../overrides.json" with { type: "json" };

it("selects only stable version tags and orders versions numerically", () => {
  expect(
    newestStable([
      "v0.1.9",
      "v0.1.13",
      "v0.1.99-nightly.20261128",
      "v0.2.0-preview.1",
      "v0.1.100",
      "latest",
    ]),
  ).toBe("v0.1.100");
  expect(newestStable(["v0.1.14-nightly.1"])).toBeUndefined();
});

it("flags upstream changes to the Groq provider files loudly", () => {
  const entries = manifest.overrides;
  expect(
    changedOverrides(entries, (upstream) => entries.find((e) => e.upstream === upstream)!.blob),
  ).toEqual([]);
  const loud = entries.filter((entry) => "loud" in entry).map((entry) => entry.upstream);
  expect(loud).toEqual(
    expect.arrayContaining([
      "packages/contracts/src/speech.ts",
      "packages/contracts/src/settings.ts",
      "apps/server/src/speech/CloudSpeech.ts",
      "apps/web/src/components/settings/VoiceSettingsPanel.tsx",
    ]),
  );
  const changed = changedOverrides(entries, (upstream) =>
    upstream === "apps/server/src/speech/CloudSpeech.ts"
      ? "new"
      : entries.find((e) => e.upstream === upstream)!.blob,
  );
  expect(changed.map((entry) => entry.upstream)).toEqual(["apps/server/src/speech/CloudSpeech.ts"]);
  expect(reviewReport(changed)).toContain("GROQ DICTATION PROVIDER");
  const quiet = changedOverrides(entries, (upstream) =>
    upstream === "apps/web/src/branding.ts"
      ? "new"
      : entries.find((e) => e.upstream === upstream)!.blob,
  );
  expect(reviewReport(quiet)).not.toContain("GROQ");
  expect(reviewReport([])).toBe("All override bases match the stable tag.");
});

it("uses only remote stable tags, peels annotated tags and verifies ancestry", () => {
  const pin = "a".repeat(40);
  const annotated = "b".repeat(40);
  const commit = "c".repeat(40);
  const commands: string[] = [];
  const read = (...args: string[]) => {
    commands.push(args.join(" "));
    switch (args[0]) {
      case "remote":
        return "https://github.com/pingdotgg/t3code.git";
      case "ls-remote":
        return [
          pin + "\trefs/tags/v1.0.0",
          annotated + "\trefs/tags/v1.1.0",
          commit + "\trefs/tags/v9.0.0-nightly.5",
        ].join("\n");
      case "fetch":
        return "";
      case "rev-parse":
        if (args[1] === "HEAD") return "d".repeat(40);
        if (args[1]!.includes("v1.0.0")) return pin;
        return args[1]!.includes("^{commit}") ? commit : annotated;
      case "merge-base":
        return pin;
      default:
        throw new Error("Unexpected Git command");
    }
  };
  expect(resolveStable("v1.0.0", undefined, read)).toMatchObject({ target: "v1.1.0", to: commit });
  expect(commands.find((line) => line.startsWith("fetch "))).toContain("--no-tags");
  expect(commands.some((line) => line.startsWith("tag "))).toBe(false);
  expect(() => resolveStable("v1.0.0", "v9.0.0-nightly.5", read)).toThrow(/stable/);
  expect(() =>
    resolveStable("v1.0.0", "v1.0.0", (...args) =>
      args[0] === "merge-base" ? commit : read(...args),
    ),
  ).toThrow(/ancestor/);
  expect(() =>
    resolveStable("v1.0.0", undefined, (...args) =>
      args[0] === "merge-base" ? args[1]! : read(...args),
    ),
  ).toThrow(/stale/);
  expect(resolveStable("v1.0.0", "v1.0.0", read).to).toBe(pin);
});

it("refuses the old blind apply, live checkout, and candidates without a matching audit", () => {
  expect(() => checkCandidate(["--apply"], "next", "head")).toThrow(/reviewed/);
  expect(() => checkCandidate(["--apply", "--accept-overrides"], "next", "head")).toThrow(
    /reviewed/,
  );
  expect(() => checkCandidate(["--apply", "next"], "next", "head", () => "slub")).toThrow(/linked/);
  const linked = (...args: string[]) => (args[0] === "branch" ? "upgrade/test" : args.join("-"));
  expect(() => checkCandidate(["--apply", "next"], "next", "head", linked)).toThrow(/audit/);
  expect(() => checkCandidate(["--accept-overrides", "next"], "next", "head", linked)).toThrow(
    /audit/,
  );
});

it("records merged input hashes only after every exact edit applies, leaving Slub's version alone", () => {
  const original = {
    baseTag: "v1.0.0",
    overrides: [
      {
        upstream: "fork.ts",
        blob: "old",
        reason: "edited in Slub",
        edits: [{ before: "x", after: "y" }],
      },
    ],
  };
  expect(() => reviewedManifest(original, "v1.1.0", () => ({ source: "xx", blob: "new" }))).toThrow(
    /fork.ts/,
  );
  expect(reviewedManifest(original, "v1.1.0", () => ({ source: "x", blob: "merged" }))).toEqual({
    baseTag: "v1.1.0",
    overrides: [{ ...original.overrides[0], blob: "merged" }],
  });
  expect(original.overrides[0]!.blob).toBe("old");
});

it("reports all blocked inputs in a partially resolved merge without changing any hashes", () => {
  const input = { blob: "old", reason: "review", upstream: "valid.ts" };
  const entries = [
    {
      ...input,
      edits: [
        { before: "before", after: "next" },
        { before: "next", after: "done" },
      ],
    },
    { ...input, upstream: "gone.ts" },
    { ...input, upstream: "duplicate.ts", edits: [{ before: "a", after: "b" }] },
    { ...input, upstream: "missing.ts", replacement: "lost.ts" },
  ];
  const blocked = blockedOverrides(
    entries,
    (path) => {
      if (path === "gone.ts") throw new Error("missing");
      return path === "duplicate.ts" ? "aa" : "before";
    },
    () => false,
  );
  expect(blocked.map((entry) => entry.upstream)).toEqual(["gone.ts", "duplicate.ts", "missing.ts"]);
  expect(entries.every((entry) => entry.blob === "old")).toBe(true);
});

it("only reports current when the fetched origin tip, pin and release ancestry agree", () => {
  const remote = (tip: string, pin: string, base: string) => (command: string) => {
    if (command === "ls-remote") return "tip\trefs/heads/slub";
    if (command === "rev-parse") return tip;
    if (command === "show") return JSON.stringify({ baseTag: pin });
    if (command === "merge-base") return base;
    throw new Error(command);
  };
  const verify = (tip: string, pin: string, base: string) =>
    verifyOriginPin("v1.2.3", "release", remote(tip, pin, base));
  expect(() => verify("tip", "v1.2.3", "release")).not.toThrow();
  expect(() => verify("local", "v1.2.3", "release")).toThrow(/Fetch/);
  expect(() => verify("tip", "v1.2.2", "release")).toThrow(/pin/);
  expect(() => verify("tip", "v1.2.3", "older")).toThrow(/ancestry/);
});
