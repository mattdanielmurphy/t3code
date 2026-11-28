// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodeURL from "node:url";
import * as NodePath from "node:path";

export const slub = NodeURL.fileURLToPath(new URL("..", import.meta.url));
export const repo = NodePath.resolve(slub, "../..");
export const app = NodePath.resolve(slub, "dist/app");
