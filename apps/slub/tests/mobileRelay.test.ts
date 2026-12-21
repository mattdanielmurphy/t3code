// @effect-diagnostics nodeBuiltinImport:off -- Audits the staged native/deployment boundary without credentials.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { parseImports } from "../scripts/features";
import { auditedSource, mobileSharedFiles } from "../scripts/stageUpstream";
import { publicEnvironment } from "../scripts/relayEnv";
import { repo, slub } from "../scripts/paths";
import manifest from "../overrides.json" with { type: "json" };

it("includes local dependencies of shared Slub modules in the phone bundle", () => {
  const staged = new Set(mobileSharedFiles());
  for (const file of staged) {
    if (!file.endsWith(".ts")) continue;
    const source = NodeFS.readFileSync(NodePath.join(slub, file), "utf8");
    for (const { specifier } of parseImports(source)) {
      if (!specifier.startsWith("./")) continue;
      const local = specifier.slice(2);
      expect(
        staged.has(local) || staged.has(local + ".ts"),
        `${file} imports ${specifier}, which is missing from the mobile stage`,
      ).toBe(true);
    }
  }
});

it("audits every mobile and relay override against the upstream blob", () => {
  for (const entry of manifest.overrides.filter((entry) =>
    /^(apps\/mobile|infra\/relay)\//.test(entry.upstream),
  )) {
    expect(auditedSource(entry.upstream)).toBeTruthy();
    expect(NodeFS.readFileSync(NodePath.join(repo, entry.upstream), "utf8")).not.toBe(
      auditedSource(entry.upstream),
    );
  }
});

it("stages every shared package edit the iPhone build copies, even after direct fork edits", () => {
  // A fork commit that edits an overridden file without refreshing its blob once stopped the
  // TestFlight build; the edits still applying is what matters, as in the desktop overlay.
  for (const entry of manifest.overrides.filter(
    (entry) =>
      /^packages\/(contracts|client-runtime|shared)\//.test(entry.upstream) &&
      !("replacement" in entry),
  )) {
    expect(auditedSource(entry.upstream)).toBeTruthy();
  }
});

it("builds Slub public config without passing secrets to client builds", () => {
  const config = publicEnvironment({
    SLUB_RELAY_URL: "https://relay.slub.cc",
    SLUB_CLERK_PUBLISHABLE_KEY: "public-test",
    SLUB_CLERK_JWT_TEMPLATE: "slub-relay",
    SLUB_CLERK_CLI_OAUTH_CLIENT_ID: "client-id",
    CLERK_SECRET_KEY: "must-stay-private",
  });
  expect(config.T3CODE_RELAY_URL).toBe("https://relay.slub.cc");
  expect(config.VITE_CLERK_JWT_TEMPLATE).toBe("slub-relay");
  expect(JSON.stringify(config)).not.toContain("must-stay-private");
  expect(() => publicEnvironment({})).toThrow("SLUB_RELAY_URL");
  expect(() => publicEnvironment({ SLUB_RELAY_URL: "http://relay.slub.cc" })).toThrow(
    "HTTPS origin",
  );
});

it("has no PlanetScale or Axiom provisioning or FCM/Chat credentials in the Slub relay", () => {
  const stack = auditedSource("infra/relay/alchemy.run.ts");
  const db = auditedSource("infra/relay/src/db.ts");
  const worker = auditedSource("infra/relay/src/worker.ts");
  expect(stack + db + worker).not.toMatch(
    /@alchemy.run\/(axiom|planetscale)|RelayObservability|MobileTelemetry\./,
  );
  expect(db).toContain('sslmode: "verify-full"');
  expect(worker).not.toContain('Config.Redacted("FCM_SERVICE_ACCOUNT")');
  expect(worker).not.toContain('Config.Redacted("T3CHAT_LINK_SECRET")');
  expect(NodeFS.readFileSync(NodePath.join(slub, "scripts/relay.ts"), "utf8")).toContain(
    'APNS_BUNDLE_ID: "ca.mattmurphy.slub.code"',
  );
});

it("keeps native push available while removing Live Activity and widget registration", () => {
  const config = auditedSource("apps/mobile/app.config.ts");
  expect(config).toContain("iosPersonalTeamBuild: false");
  expect(config).toContain('"aps-environment": "production"');
  expect(config).not.toContain('owner: "pingdotgg"');
  expect(config).not.toContain("https://u.expo.dev/");
  expect(auditedSource("apps/mobile/src/features/agent-awareness/remoteRegistration.ts")).toContain(
    "function canRegisterRemoteLiveActivities(): boolean {\n  return false;\n}",
  );
  expect(auditedSource("apps/mobile/src/widgets/publishAgentActivityWidget.ios.ts")).not.toContain(
    'import("./AgentActivityWidget")',
  );
});

it("uses one shared label for the signed iPhone build and About", () => {
  const config = auditedSource("apps/mobile/app.config.ts");
  expect(config).toContain("BuildName: process.env.SLUB_BUILD_NAME");
  expect(config).toContain("slubBuildName: process.env.SLUB_BUILD_NAME");
  const about = auditedSource("apps/mobile/src/features/settings/SettingsAboutRouteScreen.tsx");
  expect(about).toContain("Constants.expoConfig?.extra?.slubBuildName");
  expect(about).toContain("Application.nativeBuildVersion");
});
