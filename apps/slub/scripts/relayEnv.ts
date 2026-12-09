// @effect-diagnostics nodeBuiltinImport:off -- Execution-only env ingestion for Slub build tooling.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { slub } from "./paths.ts";

export const relayEnvPath = NodePath.join(slub, "relay/.env");

export function readRelayEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  if (NodeFS.existsSync(relayEnvPath)) {
    for (const [key, value] of Object.entries(
      NodeUtil.parseEnv(NodeFS.readFileSync(relayEnvPath, "utf8")),
    )) {
      if (value !== undefined) result[key] = value;
    }
  }
  return result;
}

export function publicEnvironment(values: Record<string, string>) {
  const required = (name: string) => {
    const value = values[name]?.trim();
    if (!value) throw new Error(`Set ${name} in apps/slub/relay/.env`);
    return value;
  };
  const relay = required("SLUB_RELAY_URL");
  if (new URL(relay).origin !== relay || !relay.startsWith("https://")) {
    throw new Error("SLUB_RELAY_URL must be an HTTPS origin without a trailing slash");
  }
  const key = required("SLUB_CLERK_PUBLISHABLE_KEY");
  const template = required("SLUB_CLERK_JWT_TEMPLATE");
  return {
    T3CODE_RELAY_URL: relay,
    VITE_T3CODE_RELAY_URL: relay,
    VITE_CLERK_CLI_OAUTH_CLIENT_ID: required("SLUB_CLERK_CLI_OAUTH_CLIENT_ID"),
    T3CODE_CLERK_PUBLISHABLE_KEY: key,
    VITE_CLERK_PUBLISHABLE_KEY: key,
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: key,
    T3CODE_CLERK_JWT_TEMPLATE: template,
    VITE_CLERK_JWT_TEMPLATE: template,
    EXPO_PUBLIC_CLERK_JWT_TEMPLATE: template,
    T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: required("SLUB_CLERK_CLI_OAUTH_CLIENT_ID"),
    APP_VARIANT: "production",
    T3CODE_MOBILE_UPDATES_ENABLED: "0",
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "ca.mattmurphy.slub.code",
  };
}

export function loadSlubPublicEnvironment(values = readRelayEnv()) {
  // Build entrypoints also override tracing defines: upstream's loader can restore root .env defaults.
  for (const prefix of ["T3CODE_RELAY_CLIENT_OTLP_", "EXPO_PUBLIC_OTLP_", "T3CODE_MOBILE_OTLP_"]) {
    for (const suffix of ["TRACES_URL", "TRACES_DATASET", "TRACES_TOKEN"]) {
      process.env[prefix + suffix] = "";
    }
  }
  Object.assign(process.env, publicEnvironment(values));
}
