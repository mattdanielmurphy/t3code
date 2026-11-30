// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";

import { slub } from "./paths.ts";

// The thread summary reactor imports the server's services, which typecheck under the server's
// compiler options (no DOM), so it has its own project.
const failed = ["tsconfig.json", "tsconfig.server.json"]
  .map(
    (project) =>
      NodeChildProcess.spawnSync("vp", ["exec", "effect-tsgo", "tsrs", "--noEmit", "-p", project], {
        cwd: slub,
        stdio: "inherit",
      }).status !== 0,
  )
  .some(Boolean);
process.exitCode = failed ? 1 : 0;
