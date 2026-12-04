// @effect-diagnostics nodeBuiltinImport:off -- Isolated updater fixtures.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  dismissSelfUpdateFailure,
  parseSelfUpdateLog,
  readSelfUpdateFailure,
  rememberSelfUpdateFixThread,
} from "../selfUpdateServer.ts";
import { isSlubLink, parseSlubLink, schemeLink } from "../asanaLinks.ts";
import { WS_METHODS } from "../../../packages/contracts/src/rpc.ts";
import { CLIENT_GUARDED_RPC_SCOPES } from "../../../packages/contracts/src/clientRpcPermissions.ts";

const fixtures: string[] = [];
function fixture(state = "failed", since = 42) {
  const root = NodeFS.mkdtempSync(
    NodePath.resolve(import.meta.dirname, "../tmp/self-update-failure-"),
  );
  fixtures.push(root);
  const home = NodePath.join(root, ".slub");
  const status = NodePath.join(root, ".local/state/selfupdate/slub-code.json");
  NodeFS.mkdirSync(NodePath.dirname(status), { recursive: true });
  NodeFS.mkdirSync(home);
  NodeFS.writeFileSync(
    status,
    JSON.stringify({ id: "ca.mattmurphy.slub", state, since, message: "Update failed" }),
  );
  NodeFS.writeFileSync(
    NodePath.join(home, "owner.json"),
    JSON.stringify({ repo: "/a/slub-checkout" }),
  );
  return { home, status };
}
afterEach(() => {
  for (const root of fixtures.splice(0))
    NodeFS.renameSync(root, NodePath.join(process.env.HOME!, ".Trash", NodePath.basename(root)));
});

describe("update failure log", () => {
  it("selects the last run and its commit and error", () => {
    const result = parseSelfUpdateLog(
      "old error: nope\nMonday: updating abcdef0123\nold build\nTuesday: updating 1234567\nerror: missing module\ncleanup complete\n",
    );
    expect(result).toEqual({
      commit: "1234567",
      error: "error: missing module",
      excerpt: "Tuesday: updating 1234567\nerror: missing module\ncleanup complete",
    });
  });
  it("accepts a run-start marker without a commit and falls back to the last nonempty line", () => {
    expect(parseSelfUpdateLog("error: old\nself-update run start\nfinished badly\n\n")).toEqual({
      commit: null,
      error: "finished badly",
      excerpt: "self-update run start\nfinished badly",
    });
  });
  it.each(["Error bundling", "build failed", "process exited with code 2", "non-zero exit"])(
    "finds %s before cleanup",
    (error) => {
      expect(parseSelfUpdateLog(`${error}\ncleanup`).error).toBe(error);
    },
  );
  it("collapses consecutive codesign noise before applying the line cap", () => {
    const log = [
      "updating abcdef0",
      ...Array.from({ length: 500 }, (_, n) => `/binary/${n}: replacing existing signature`),
      "error: signing failed",
    ].join("\n");
    expect(parseSelfUpdateLog(log).excerpt).toBe(
      "updating abcdef0\n[500 codesign replacing existing signature lines]\nerror: signing failed",
    );
  });
  it("caps both line count and UTF-8 bytes and retains the end", () => {
    const result = parseSelfUpdateLog(
      [
        "updating abcdef0",
        ...Array.from({ length: 150 }, () => "é".repeat(500)),
        "error: end",
      ].join("\n"),
    );
    expect(result.commit).toBe("abcdef0");
    expect(result.excerpt.split("\n").length).toBeLessThanOrEqual(80);
    expect(Buffer.byteLength(result.excerpt)).toBeLessThanOrEqual(12 * 1024);
    expect(result.excerpt.endsWith("error: end")).toBe(true);
    expect(Buffer.byteLength(parseSelfUpdateLog("é".repeat(20000)).excerpt)).toBeLessThanOrEqual(
      12 * 1024,
    );
  });
});

describe("update failure state", () => {
  it("guards all failure RPCs with environment maintenance permission", () => {
    const methods = WS_METHODS as unknown as Record<string, string>;
    const scopes = CLIENT_GUARDED_RPC_SCOPES as unknown as Record<string, string>;
    for (const suffix of ["Failure", "Dismiss", "FixThread"]) {
      const method = methods[`serverSlubSelfUpdate${suffix}`]!;
      expect(method).toBe(`server.slubSelfUpdate${suffix}`);
      expect(scopes[method]).toBe(scopes[methods.serverSlubSelfUpdateInstall!]);
      expect(scopes[method]).toBeTruthy();
    }
  });
  it("reads a huge log tail, owner checkout and status message", () => {
    const { home } = fixture();
    NodeFS.writeFileSync(
      NodePath.join(home, "self-update.log"),
      `${"old log\n".repeat(200000)}updating abcdef0\nError: broken build\n`,
    );
    expect(readSelfUpdateFailure(home)).toMatchObject({
      repo: "/a/slub-checkout",
      message: "Update failed",
      since: 42,
      commit: "abcdef0",
      error: "Error: broken build",
      fixThread: null,
    });
  });
  it("remembers only the first fix thread per failure and ignores an older failure", () => {
    const { home, status } = fixture();
    const first = { since: 42, threadId: "thread-one", draftId: "draft-one" };
    rememberSelfUpdateFixThread(home, first);
    expect(
      rememberSelfUpdateFixThread(home, { since: 42, threadId: "two", draftId: "two" }).threadId,
    ).toBe("thread-one");
    expect(readSelfUpdateFailure(home)?.fixThread?.threadId).toBe("thread-one");
    NodeFS.writeFileSync(
      status,
      JSON.stringify({ id: "ca.mattmurphy.slub", state: "failed", since: 43 }),
    );
    expect(readSelfUpdateFailure(home)?.fixThread).toBeNull();
    expect(() => rememberSelfUpdateFixThread(home, first)).toThrow("changed");
    expect(dismissSelfUpdateFailure(home, 42)).toBe(false);
    expect(dismissSelfUpdateFailure(home, 43)).toBe(true);
    expect(NodeFS.existsSync(status)).toBe(false);
  });
  it("never reads details or dismisses a nonfailed update", () => {
    const { home, status } = fixture("building");
    expect(readSelfUpdateFailure(home)).toBeNull();
    expect(dismissSelfUpdateFailure(home, 42)).toBe(false);
    expect(NodeFS.existsSync(status)).toBe(true);
  });
  it("routes the exact deep link and the desktop rewrite", () => {
    expect(parseSlubLink("slubcode://update-failure")).toEqual({ kind: "update-failure" });
    expect(isSlubLink("t3code://update-failure")).toBe(true);
    expect(schemeLink({ kind: "update-failure" })).toBe("slubcode://update-failure");
    expect(isSlubLink("https://open.slub.cc/update-failure")).toBe(false);
  });
});
