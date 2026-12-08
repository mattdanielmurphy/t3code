// @effect-diagnostics nodeBuiltinImport:off -- Run directly as a setup command.
import { spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, parse } from "node:path";

const [name, folder, ...extra] = process.argv.slice(2);
const home = homedir();
const env = {
  ...process.env,
  PATH: [join(home, ".bun", "bin"), process.env.PATH].filter(Boolean).join(delimiter),
};
const run = (command: string, ...args: string[]) => {
  const result = spawnSync(command, args, { env, cwd: home, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};

if (extra.length || (name !== undefined && (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) || !folder))) {
  console.error("Usage: bun run setup-search [collection-name folder]");
  process.exit(2);
}

if (name && folder) {
  const dir = realpathSync(folder);
  if (dir === realpathSync(home) || dir === parse(dir).root || !statSync(dir).isDirectory()) {
    throw new Error("Choose a specific documentation folder.");
  }
  ensureQmd();
  run("qmd", "--index", "slub-code", "collection", "add", dir, "--name", name);
} else {
  ensureQmd();
  run("qmd", "--index", "slub-code", "status");
}

function ensureQmd() {
  if (spawnSync("qmd", ["--version"], { env, cwd: home }).status !== 0) {
    run("bun", "install", "--global", "@tobilu/qmd@2.9.0");
  }
}
