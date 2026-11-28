// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import { app, repo, slub } from "./paths.ts";

const requireDesktop = NodeModule.createRequire(
  NodePath.resolve(repo, "apps/desktop/package.json"),
);
const electron = requireDesktop("electron") as string;
// Source launches always isolate data; the packaged app deliberately inherits upstream's ~/.t3 default.
const t3Home = NodePath.resolve(slub, "tmp/home");
NodeFS.mkdirSync(t3Home, { recursive: true });
const env: NodeJS.ProcessEnv = {
  ...process.env,
  T3CODE_HOME: t3Home,
  T3CODE_DISABLE_AUTO_UPDATE: "1",
};
delete env.ELECTRON_RUN_AS_NODE;
const child = NodeChildProcess.spawn(electron, [app], {
  stdio: "inherit",
  env,
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
