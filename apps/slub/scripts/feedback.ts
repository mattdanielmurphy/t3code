// @effect-diagnostics nodeBuiltinImport:off -- Explicit deployment command only.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { slub } from "./paths.ts";

const WRANGLER = "wrangler@4.20.0";
const DATABASE = "slub-feedback";
const DOMAIN = "feedback.slub.cc";
const envPath = NodePath.join(slub, "feedback/.env");

if (process.argv[2] !== "deploy") throw new Error("Use: bun run feedback:deploy");

const values = NodeFS.existsSync(envPath)
  ? NodeUtil.parseEnv(NodeFS.readFileSync(envPath, "utf8"))
  : {};
// Without an API token, wrangler uses its own `wrangler login` session.
for (const key of ["CLOUDFLARE_ACCOUNT_ID", "SLUB_FEEDBACK_TALLIES_TOKEN"]) {
  if (!values[key]) throw new Error(`Set ${key} in apps/slub/feedback/.env`);
}
// Credentials reach wrangler only through its environment, never its arguments.
const env = {
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID,
  ...(values.CLOUDFLARE_API_TOKEN ? { CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN } : {}),
};

function wrangler(args: string[], input?: string, allowFailure = false) {
  const result = NodeChildProcess.spawnSync("bunx", [WRANGLER, ...args], {
    cwd: slub,
    env,
    ...(input === undefined ? {} : { input }),
    encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", "pipe", "inherit"],
  });
  if (!allowFailure && (result.error || result.status !== 0)) {
    throw new Error(`wrangler ${args[0]} failed`);
  }
  return result.stdout;
}

// Creating a database that already exists fails, which is fine on a redeploy.
wrangler(["d1", "create", DATABASE], undefined, true);
const listed = JSON.parse(wrangler(["d1", "list", "--json"])) as Array<{
  uuid: string;
  name: string;
}>;
const databaseId = listed.find((database) => database.name === DATABASE)?.uuid;
if (!databaseId) throw new Error(`Could not find the ${DATABASE} database`);

const workDir = NodePath.join(slub, "tmp/feedback");
NodeFS.mkdirSync(workDir, { recursive: true });
const config = NodePath.join(workDir, "wrangler.jsonc");
NodeFS.writeFileSync(
  config,
  JSON.stringify(
    {
      name: "slub-feedback",
      main: NodePath.join(slub, "feedback/worker.ts"),
      compatibility_date: "2025-06-01",
      routes: [{ pattern: DOMAIN, custom_domain: true }],
      d1_databases: [{ binding: "DB", database_name: DATABASE, database_id: databaseId }],
    },
    null,
    2,
  ),
);

wrangler([
  "d1",
  "execute",
  DATABASE,
  "--remote",
  "--config",
  config,
  "--file",
  NodePath.join(slub, "feedback/schema.sql"),
]);
wrangler(["deploy", "--config", config]);
wrangler(
  ["secret", "put", "TALLIES_TOKEN", "--config", config],
  values.SLUB_FEEDBACK_TALLIES_TOKEN,
);
console.log(`Deployed https://${DOMAIN}`);
