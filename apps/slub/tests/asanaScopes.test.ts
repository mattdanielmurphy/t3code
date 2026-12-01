// @effect-diagnostics nodeBuiltinImport:off -- Reads the override manifest from disk.
import * as NodeFS from "node:fs";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { SlubAsanaChangeInput, SlubAsanaStateInput } from "../asanaContract.ts";

const isState = Schema.is(SlubAsanaStateInput);
const isChange = Schema.is(SlubAsanaChangeInput);

describe("Asana websocket methods split by what they touch", () => {
  it("reads go through the state method, which can only read", () => {
    expect(isState({ action: "state", threadId: "t1", projectId: "p1" })).toBe(true);
    for (const action of [
      { action: "connect", token: "x" },
      { action: "disconnect" },
      { action: "settings", autoAttach: false },
      { action: "setBoard", projectId: "p1", url: "" },
      { action: "link", threadId: "t1", card: "5555" },
      { action: "unlink", threadId: "t1" },
      { action: "card", taskGid: "5555" },
    ]) {
      expect(isState(action)).toBe(false);
    }
  });

  it("the settings-write method refuses the read action", () => {
    expect(isChange({ action: "state", threadId: "t1" })).toBe(false);
    expect(isChange({ action: "connect", token: "x" })).toBe(true);
    expect(isChange({ action: "unlink", threadId: "t1" })).toBe(true);
    expect(isChange({ action: "card", taskGid: "5555" })).toBe(true);
  });

  it("guards the read method with read scope and the change method with settings-write", () => {
    const manifest = JSON.parse(
      NodeFS.readFileSync(new URL("../overrides.json", import.meta.url), "utf8"),
    ) as {
      overrides: Array<{ upstream: string; edits?: Array<{ after: string }> }>;
    };
    const guarded = manifest.overrides
      .filter((entry) => entry.upstream === "packages/contracts/src/clientRpcPermissions.ts")
      .flatMap((entry) => entry.edits ?? [])
      .map((edit) => edit.after)
      .join("\n");
    expect(guarded).toContain("[WS_METHODS.serverSlubAsana]: AuthSettingsWriteScope");
    expect(guarded).toContain("[WS_METHODS.serverSlubAsanaState]: AuthOrchestrationReadScope");
  });
});
