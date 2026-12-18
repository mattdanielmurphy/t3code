// @effect-diagnostics nodeBuiltinImport:off -- Tooling script; no Effect runtime yet.
// Usage: <command that prints the key> | node apps/slub/scripts/seed-speech-key.ts <provider> [--base-dir <dir>]
// e.g. python3 ~/projects/ai-os/scripts/aios_secret.py stdin slub-dictation-token-slub-code | node apps/slub/scripts/seed-speech-key.ts slub
// (Groq and OpenRouter keys stay for the classifiers; dictation uses only the Slub Dictation token.)
// Reads one API key from stdin and saves it through the app's own cloud-speech store
// (CloudSpeech.setKey, the same one Settings → Voice writes). The key is never printed or stored elsewhere.
import * as NodePath from "node:path";
import { createServer } from "vite-plus";
import { slubOverlay } from "./overlay.ts";

const PROVIDERS = ["slub", "groq", "openai", "xai", "openrouter"];
const args = process.argv.slice(2);
const baseFlag = args.indexOf("--base-dir");
const baseDir = baseFlag === -1 ? undefined : args[baseFlag + 1];
const provider = args.find(
  (arg, i) => !arg.startsWith("--") && (baseFlag === -1 || i !== baseFlag + 1),
);
if (!provider || !PROVIDERS.includes(provider)) {
  console.error(
    `Usage: <key on stdin> | node apps/slub/scripts/seed-speech-key.ts <${PROVIDERS.join("|")}> [--base-dir <dir>]`,
  );
  process.exit(2);
}
let text = "";
for await (const chunk of process.stdin) text += String(chunk);
const key = text.trim();
if (!key) {
  console.error("No key arrived on stdin.");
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
    seed: (input: {
      key: string;
      provider: string;
      baseDir?: string;
    }) => Promise<Record<string, boolean>>;
  };
  const configured = await seed({ key, provider, ...(baseDir ? { baseDir } : {}) });
  console.log(`configured: ${JSON.stringify(configured)}`);
  if (configured[provider] !== true) process.exitCode = 1;
} finally {
  await server.close();
}
