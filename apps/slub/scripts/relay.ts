// @effect-diagnostics nodeBuiltinImport:off -- Explicit deployment and migration commands only.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import { readRelayEnv } from "./relayEnv.ts";
import { stageUpstream } from "./stageUpstream.ts";
import { repo, slub } from "./paths.ts";

const action = process.argv[2];
if (!["stage", "deploy", "migrate"].includes(action ?? ""))
  throw new Error("Use stage, deploy or migrate");
const values = readRelayEnv();
const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
  const result = NodeChildProcess.spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error(`${command} failed`);
};
if (action === "migrate") {
  if (!values.SLUB_RELAY_DATABASE_URL) throw new Error("Set SLUB_RELAY_DATABASE_URL");
  const url = new URL(values.SLUB_RELAY_DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("Expected Postgres URL");
  // Password travels only in the child environment. psql never receives a URL in argv/logs.
  const env = {
    ...process.env,
    // Homebrew installs psql keg-only (libpq), so it is not on PATH by default.
    PATH: `/opt/homebrew/opt/libpq/bin:${process.env.PATH ?? ""}`,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: "system",
  };
  const migrations = NodePath.join(repo, "infra/relay/migrations/postgres");
  const lines = [
    "\\set ON_ERROR_STOP on",
    "BEGIN;",
    "SELECT pg_advisory_xact_lock(734329451);",
    "CREATE TABLE IF NOT EXISTS slub_relay_migrations (name text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());",
  ];
  for (const name of NodeFS.readdirSync(migrations).sort()) {
    const path = NodePath.join(migrations, name, "migration.sql");
    if (!NodeFS.existsSync(path)) continue;
    const sql = NodeFS.readFileSync(path, "utf8");
    const hash = NodeCrypto.createHash("sha256").update(sql).digest("hex");
    lines.push(
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM slub_relay_migrations WHERE name = '${name}' AND hash <> '${hash}') THEN RAISE EXCEPTION 'Applied migration changed'; END IF; END $$;`,
      `SELECT NOT EXISTS(SELECT 1 FROM slub_relay_migrations WHERE name = '${name}') AS pending \\gset`,
      "\\if :pending",
      sql,
      `INSERT INTO slub_relay_migrations(name, hash) VALUES ('${name}', '${hash}');`,
      "\\endif",
    );
  }
  lines.push("COMMIT;");
  const script = NodePath.join(slub, "tmp/relay-migrate.sql");
  NodeFS.mkdirSync(NodePath.dirname(script), { recursive: true });
  NodeFS.writeFileSync(script, lines.join("\n"));
  run("psql", ["-X", "-q", "-f", script], slub, env);
} else {
  const relay = stageUpstream("relay");
  if (action === "deploy") {
    for (const key of [
      "CLOUDFLARE_ACCOUNT_ID",
      "CLOUDFLARE_API_TOKEN",
      "SLUB_RELAY_DATABASE_URL",
      "SLUB_RELAY_DB_CA_ID",
      "CLERK_SECRET_KEY",
      "SLUB_CLERK_PUBLISHABLE_KEY",
      "CLERK_JWT_AUDIENCE",
      "APNS_KEY_ID",
      "APNS_PRIVATE_KEY",
    ]) {
      if (!values[key]) throw new Error(`Set ${key} in apps/slub/relay/.env`);
    }
    const env = {
      ...process.env,
      ...values,
      CLERK_PUBLISHABLE_KEY: values.SLUB_CLERK_PUBLISHABLE_KEY,
      RELAY_API_ZONE_NAME: "slub.cc",
      RELAY_TUNNEL_ZONE_NAME: "slub.cc",
      RELAY_DOMAIN: "relay.slub.cc",
      APNS_ENABLED: "true",
      APNS_ENVIRONMENT: "production",
      APNS_TEAM_ID: "457ZKWNUB2",
      APNS_BUNDLE_ID: "ca.mattmurphy.slub.code",
      FCM_SERVICE_ACCOUNT: "",
      T3CHAT_LINK_SECRET: "",
    };
    run(
      "bun",
      ["node_modules/alchemy/bin/cli.js", "deploy", "--stage", "prod", "--yes"],
      relay,
      env,
    );
  } else console.log(`Slub relay staged at ${relay}; no resources deployed`);
}
