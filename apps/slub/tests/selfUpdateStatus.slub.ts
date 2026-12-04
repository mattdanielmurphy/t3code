// @effect-diagnostics nodeBuiltinImport:off -- Isolated status-file fixtures.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { selfUpdatePresentation } from "../selfUpdateContract.ts";
import { readSelfUpdateStatus } from "../selfUpdateServer.ts";

describe("Slub Code self-update presentation", () => {
  it.each([
    ["building", "checking", false],
    ["waiting", "downloaded", false],
    ["updating", "checking", true],
    ["failed", "idle", false],
  ] as const)("maps %s to existing %s state", (state, icon, disabled) => {
    expect(selfUpdatePresentation({ state, logPath: "log", installQueued: false })).toEqual({
      icon,
      disabled,
    });
  });
  it("disables the building pill once an install is queued", () => {
    expect(
      selfUpdatePresentation({ state: "building", logPath: "log", installQueued: true }),
    ).toEqual({ icon: "checking", disabled: true });
  });
  it("reports a queued install from the flag file", () => {
    const root = NodePath.resolve(import.meta.dirname, "../tmp");
    NodeFS.mkdirSync(root, { recursive: true });
    const parent = NodeFS.mkdtempSync(NodePath.join(root, "update-queued-"));
    const home = NodePath.join(parent, ".slub");
    const statusPath = NodePath.join(parent, ".local/state/selfupdate/slub-code.json");
    NodeFS.mkdirSync(NodePath.dirname(statusPath), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(home, "self-update"), { recursive: true });
    NodeFS.writeFileSync(
      statusPath,
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "building" }),
    );
    expect(readSelfUpdateStatus(home)?.installQueued).toBe(false);
    NodeFS.writeFileSync(NodePath.join(home, "self-update/install-when-ready"), "yes\n");
    expect(readSelfUpdateStatus(home)?.installQueued).toBe(true);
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
      installQueued: false,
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
    expect(
      selfUpdatePresentation({ state: "updated", logPath: "log", installQueued: false }),
    ).toBeNull();
    expect(readSelfUpdateStatus("/nonexistent/slub-status-fixture/.slub")).toBeNull();
  });
});
