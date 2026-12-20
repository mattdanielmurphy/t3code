// @effect-diagnostics nodeBuiltinImport:off -- Isolated process and web shipment fixtures.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import { expect, it } from "vite-plus/test";

import { slub } from "../scripts/paths.ts";
import { webShipments } from "../scripts/webShipments.ts";
import { WEB_STAMP_FILE } from "../webLane.ts";

it("serves a frontend update while the same backend job continues to completion", async () => {
  const tmp = NodePath.join(slub, "tmp");
  NodeFS.mkdirSync(tmp, { recursive: true });
  const home = NodeFS.mkdtempSync(NodePath.join(tmp, "frontend-continuity-"));
  const web = NodePath.join(home, "web");
  const shipments = webShipments(web);
  const bundle = (dir: string, stamp: string, key: string, targetKey?: string) => {
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, "index.html"), stamp);
    NodeFS.writeFileSync(
      NodePath.join(dir, WEB_STAMP_FILE),
      JSON.stringify({ stamp, key, interfaceKey: "wire", targetKey }),
    );
  };

  // The child owns both startup resolvers and an unfinished streaming job. Each input
  // batch is a checkpoint, so the test never has to race a timer to publish an update.
  const worker = `
    import { readFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    import { makeDesktopWebLanes, makeWebDirResolver } from "./webLane.ts";
    const home = process.argv[1];
    const serve = makeWebDirResolver(home + "/app", home);
    const desktop = makeDesktopWebLanes(home + "/app", home);
    const page = dir => readFileSync(dir + "/index.html", "utf8");
    let total = 0;
    for await (const batch of createInterface({ input: process.stdin })) {
      total += Number(batch);
      console.log(process.pid, total, page(serve()), page(desktop("app").directory));
    }
    console.log("finished", total);
  `;
  bundle(NodePath.join(home, "app"), "installed", "v1");
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["--input-type=module", "-e", worker, home],
    {
      cwd: slub,
    },
  );
  const closed = new Promise((resolve) =>
    child.once("close", (code, signal) => resolve([code, signal])),
  );
  const progress = NodeReadline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    child.stdin.write("2\n");
    expect((await progress.next()).value).toBe(`${child.pid} 2 installed installed`);

    bundle(NodePath.join(web, "1000"), "incompatible", "v2");
    shipments.flip("current", "1000");
    child.stdin.write("3\n");
    expect((await progress.next()).value).toBe(`${child.pid} 5 installed installed`);

    bundle(NodePath.join(web, "2000"), "updated", "v2", "v1");
    shipments.flip("current", "2000");
    shipments.prune();
    child.stdin.end("7\n");
    expect((await progress.next()).value).toBe(`${child.pid} 12 updated updated`);
    expect((await progress.next()).value).toBe("finished 12");
    expect(await closed).toEqual([0, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
});
