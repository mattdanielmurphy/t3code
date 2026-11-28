// @effect-diagnostics nodeBuiltinImport:off -- Tooling script; no Effect runtime yet.
// Usage: node apps/slub/scripts/seed-groq-key.ts <path-to-.env> [--base-dir <dir>]
// Reads GROQ_API_KEY from the .env text and saves it through the app's own cloud-speech store
// (CloudSpeech.setKey, the same one Settings → Voice writes). The key is never printed or stored elsewhere.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createServer } from "vite-plus";
import { slubOverlay } from "./overlay.ts";

const args = process.argv.slice(2);
const baseFlag = args.indexOf("--base-dir");
const baseDir = baseFlag === -1 ? undefined : args[baseFlag + 1];
const envPath = args.find(
  (arg, i) => !arg.startsWith("--") && (baseFlag === -1 || i !== baseFlag + 1),
);
if (!envPath) {
  console.error("Usage: node apps/slub/scripts/seed-groq-key.ts <path-to-.env> [--base-dir <dir>]");
  process.exit(2);
}

const match = /^\s*(?:export\s+)?GROQ_API_KEY\s*=\s*(.*)$/m.exec(
  NodeFS.readFileSync(envPath, "utf8"),
);
const key = match?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");
if (!key) {
  console.error(`GROQ_API_KEY is not set in ${envPath}.`);
  process.exit(1);
}

const server = await createServer({
  configFile: false,
  logLevel: "silent",
  plugins: [slubOverlay()],
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
});
try {
  const { seed } = (await server.ssrLoadModule(
    NodePath.join(import.meta.dirname, "seed-groq-key-impl.ts"),
  )) as {
    seed: (input: { key: string; baseDir?: string }) => Promise<Record<string, boolean>>;
  };
  const configured = await seed({ key, ...(baseDir ? { baseDir } : {}) });
  console.log(`configured: ${JSON.stringify(configured)}`);
  if (configured.groq !== true) process.exitCode = 1;
} finally {
  await server.close();
}
