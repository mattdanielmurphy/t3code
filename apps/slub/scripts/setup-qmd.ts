// @effect-diagnostics nodeBuiltinImport:off -- Run directly as a setup command.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const [name, folder, ...extra] = process.argv.slice(2);
const home = NodeOS.homedir();
const env = {
  ...process.env,
  PATH: [
    NodePath.join(home, ".bun", "bin"),
    process.env.PATH,
    ...(NodeOS.type() === "Darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : []),
  ]
    .filter(Boolean)
    .join(NodePath.delimiter),
};
const run = (command: string, ...args: string[]) => {
  const result = NodeChildProcess.spawnSync(command, args, { env, cwd: home, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};

if (extra.length || (name !== undefined && (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) || !folder))) {
  console.error("Usage: bun run setup-search [collection-name folder]");
  process.exit(2);
}

if (name && folder) {
  const dir = NodeFS.realpathSync(folder);
  if (
    dir === NodeFS.realpathSync(home) ||
    dir === NodePath.parse(dir).root ||
    !NodeFS.statSync(dir).isDirectory()
  ) {
    throw new Error("Choose a specific documentation folder.");
  }
  ensureQmd();
  run("qmd", "--index", "slub-code", "collection", "add", dir, "--name", name);
} else {
  ensureQmd();
  run("qmd", "--index", "slub-code", "status");
}

function ensureQmd() {
  if (NodeChildProcess.spawnSync("qmd", ["--version"], { env, cwd: home }).status !== 0) {
    if (NodeChildProcess.spawnSync("node", ["--version"], { env, cwd: home }).status !== 0) {
      throw new Error(
        "Local note search needs Node.js and Bun. Install Node.js, then run setup-search again.",
      );
    }
    run("bun", "install", "--global", "@tobilu/qmd@2.9.0");
    run("qmd", "--version");
  }
}
