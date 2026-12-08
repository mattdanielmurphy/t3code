// @effect-diagnostics nodeBuiltinImport:off -- Test fixtures on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterAll, expect, it } from "vite-plus/test";

import { slub } from "../scripts/paths.ts";
import { webShipments } from "../scripts/webShipments.ts";
import { WEB_STAMP_FILE, type WebLaneLink } from "../webLane.ts";

const root = NodePath.join(slub, "tmp", `web-shipments-test-${process.pid}`);
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const fixture = (name: string) => {
  const webRoot = NodePath.join(root, name, "web");
  const lanes = webShipments(webRoot);
  let clock = 1000;
  const ship = (link: WebLaneLink) => {
    const id = String(clock++);
    const dir = NodePath.join(webRoot, id);
    NodeFS.mkdirSync(dir, { recursive: true });
    const lane = link === "alpha" ? { lane: "alpha" } : {};
    NodeFS.writeFileSync(
      NodePath.join(dir, WEB_STAMP_FILE),
      JSON.stringify({ stamp: id, key: "k", ...lane }),
    );
    lanes.flip(link, id);
    lanes.prune();
    return id;
  };
  return { webRoot, lanes, ship };
};

it("ships to alpha without touching the stable link", () => {
  const { lanes, ship } = fixture("independent");
  const stable = ship("current");
  const alpha = ship("alpha");
  expect(lanes.live("current")).toBe(stable);
  expect(lanes.live("alpha")).toBe(alpha);
  expect(lanes.bundles("current")).toEqual([stable]);
  expect(lanes.bundles("alpha")).toEqual([alpha]);
});

it("never prunes a bundle either link points to", () => {
  const { webRoot, lanes, ship } = fixture("prune");
  const stable = ship("current");
  const alphas = Array.from({ length: 6 }, () => ship("alpha"));
  expect(lanes.live("current")).toBe(stable);
  expect(lanes.bundles("alpha")).toEqual(alphas.slice(-3));

  lanes.flip("alpha", stable);
  for (let index = 0; index < 4; index++) ship("current");
  expect(NodeFS.existsSync(NodePath.join(webRoot, stable))).toBe(true);
  expect(lanes.bundles("current")).toHaveLength(4);
});

it("rolls each lane back within its own bundles", () => {
  const { webRoot, lanes, ship } = fixture("rollback");
  const firstStable = ship("current");
  const firstAlpha = ship("alpha");
  ship("current");
  const secondAlpha = ship("alpha");

  expect(lanes.rollback("alpha")).toBe(firstAlpha);
  expect(lanes.live("current")).not.toBe(firstStable);
  expect(lanes.rollback("alpha")).toBeNull();
  expect(NodeFS.existsSync(NodePath.join(webRoot, "alpha"))).toBe(false);
  expect(lanes.rollback("alpha")).toBeUndefined();

  expect(lanes.rollback("current")).toBe(firstStable);
  expect(lanes.rollback("current")).toBeUndefined();
  expect(NodeFS.existsSync(NodePath.join(webRoot, secondAlpha))).toBe(true);
});
