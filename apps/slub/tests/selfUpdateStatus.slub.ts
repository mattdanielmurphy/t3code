// @effect-diagnostics nodeBuiltinImport:off -- Isolated status-file fixtures.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { selfUpdatePresentation } from "../selfUpdateContract.ts";
import { readSelfUpdateStatus } from "../selfUpdateServer.ts";

describe("Slub Code self-update presentation", () => {
  it.each([
    ["building", "checking", true],
    ["waiting", "downloaded", false],
    ["updating", "checking", true],
    ["failed", "idle", true],
  ] as const)("maps %s to existing %s state", (state, icon, disabled) => {
    expect(selfUpdatePresentation({ state, logPath: "log" })).toEqual({ icon, disabled });
  });
  it("reads only recognized Slub Code states from the selected home", () => {
    const root = NodePath.resolve(import.meta.dirname, "../tmp");
    NodeFS.mkdirSync(root, { recursive: true });
    const parent = NodeFS.mkdtempSync(NodePath.join(root, "update-status-"));
    const home = NodePath.join(parent, ".slub");
    const statusPath = NodePath.join(parent, ".local/state/selfupdate/slub-code.json");
    NodeFS.mkdirSync(NodePath.dirname(statusPath), { recursive: true });
    NodeFS.writeFileSync(
      statusPath,
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "waiting" }),
    );
    expect(readSelfUpdateStatus(home)).toEqual({
      state: "waiting",
      logPath: NodePath.join(home, "self-update.log"),
    });
    for (const contents of [
      "{broken",
      "null",
      JSON.stringify({ id: "another.app", state: "waiting" }),
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "unknown" }),
    ]) {
      NodeFS.writeFileSync(statusPath, contents);
      expect(readSelfUpdateStatus(home)).toBeNull();
    }
  });

  it("leaves upstream behavior active when missing or updated", () => {
    expect(selfUpdatePresentation(null)).toBeNull();
    expect(selfUpdatePresentation({ state: "updated", logPath: "log" })).toBeNull();
    expect(readSelfUpdateStatus("/nonexistent/slub-status-fixture/.slub")).toBeNull();
  });
});
