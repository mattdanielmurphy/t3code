import { expect, it } from "vite-plus/test";
import { changedOverrides, newestStable, reviewReport } from "../scripts/upgrade";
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
