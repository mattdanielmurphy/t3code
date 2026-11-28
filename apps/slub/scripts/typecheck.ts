// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";

import { slub } from "./paths.ts";

const result = NodeChildProcess.spawnSync(
  "vp",
  ["exec", "effect-tsgo", "tsrs", "--noEmit", "-p", "tsconfig.json"],
  {
    cwd: slub,
    stdio: "inherit",
  },
);
process.exitCode = result.status ?? 1;
