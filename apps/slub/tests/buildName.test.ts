import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { applyEdits } from "../scripts/overlay.ts";
import manifest from "../overrides.json" with { type: "json" };
import { repo } from "../scripts/paths.ts";
import { webBuildLabel } from "../webLane.ts";

it("shows a name alongside the canonical web stamp, with legacy fallback", () => {
  const stamp = "Dec 10 14:02 · abc1234";
  expect(webBuildLabel({ stamp, buildName: "Lapis" })).toBe(`Lapis · ${stamp}`);
  expect(webBuildLabel({ stamp })).toBe(stamp);
  expect(webBuildLabel({ stamp, buildName: "Lapis Tiger" })).toBe(stamp);
});

it("applies the About-panel name to the pinned desktop overlay", () => {
  const entry = manifest.overrides.find((item) => item.upstream.endsWith("/DesktopAppIdentity.ts"));
  expect(entry).toBeDefined();
  const source = NodeFS.readFileSync(NodePath.join(repo, entry!.upstream), "utf8");
  const overlay = applyEdits(source, entry!);
  expect(overlay).toContain("slubBuildName: Schema.optional(Schema.String)");
  expect(overlay).toContain("version: Option.getOrElse(commitHash");
  expect(overlay).toContain("${environment.appVersion} · ${buildName}");
});

it("shows the archived iOS name with the existing version and build", () => {
  const entry = manifest.overrides.find((item) => item.upstream.endsWith("/SettingsAboutRouteScreen.tsx"));
  expect(entry).toBeDefined();
  const source = NodeFS.readFileSync(NodePath.join(repo, entry!.upstream), "utf8");
  const overlay = applyEdits(source, entry!);
  expect(overlay).toContain("Application.nativeBuildVersion");
  expect(overlay).toContain("Constants.expoConfig?.extra?.slubBuildName");
  expect(overlay).toContain("[versionWithBuild, variantLabel, buildName]");
});
