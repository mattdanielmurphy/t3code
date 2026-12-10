// @effect-diagnostics nodeBuiltinImport:off -- Release tooling invokes the shared publisher.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { repo } from "./paths.ts";

function nameTool(...args: string[]): string {
  const kit = process.env.HUD_KIT ?? resolve(repo, "../hud-kit");
  return execFileSync("python3", [resolve(kit, "selfupdate/build_name.py"), ...args], {
    encoding: "utf8",
  }).trim();
}

export const assignBuildName = (lane: string, id: string): string =>
  nameTool("assign", `slub/${lane}`, id);

export const stampBuildName = (plist: string, name: string): void => {
  nameTool("plist", plist, name);
};
