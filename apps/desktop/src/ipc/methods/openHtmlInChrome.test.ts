import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeURL from "node:url";
import { ChildProcessSpawner } from "effect/process";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { openHtmlInChrome } from "./openHtmlInChrome.ts";

it.effect("opens only regular HTML files in Chrome on the local Mac", () =>
  Effect.gen(function* () {
    const launches: Array<readonly unknown[]> = [];
    let exitCode = 0;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const scratch = NodeURL.fileURLToPath(new URL("../../../../../tmp", import.meta.url));
    yield* fs.makeDirectory(scratch, { recursive: true });
    const stateDir = yield* fs.makeTempDirectoryScoped({ directory: scratch });
    const html = path.join(stateDir, "test ; page.HTML");
    const htm = path.join(stateDir, "home.htm");
    const nonHtml = path.join(stateDir, "other.pdf");
    const alias = path.join(stateDir, "alias.html");
    const directory = path.join(stateDir, "directory.html");
    yield* fs.writeFileString(path.join(stateDir, "environment-id"), "host\n");
    yield* fs.writeFileString(html, "<p>Test</p>");
    yield* fs.writeFileString(htm, "<p>Test</p>");
    yield* fs.writeFileString(nonHtml, "");
    yield* fs.symlink(nonHtml, alias);
    yield* fs.makeDirectory(directory);
    const run = (target: string, environmentId = "host", platform = "darwin") =>
      openHtmlInChrome.handler({ environmentId, path: target }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, {
          ...spawner,
          exitCode: (command) => {
            if (command._tag !== "StandardCommand") return Effect.die("Unexpected pipe");
            launches.push([command.command, command.args]);
            return Effect.succeed(ChildProcessSpawner.ExitCode(exitCode));
          },
        }),
        Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
          path,
          stateDir,
          homeDirectory: stateDir,
          platform,
        } as DesktopEnvironment.DesktopEnvironment["Service"]),
      );

    for (const invalid of [
      "--args.html",
      "https://chrome-launch-fixture.invalid/report.html",
      "file:///local/page.html",
      "//server/share/page.html",
      `${html}\0.html`,
      nonHtml,
      alias,
      directory,
      path.join(stateDir, "missing.html"),
    ]) {
      assert.isFalse(yield* run(invalid), invalid);
    }
    assert.isFalse(yield* run(html, "remote"));
    assert.isFalse(yield* run(html, "host", "linux"));
    assert.strictEqual(launches.length, 0);

    assert.isTrue(yield* run(html));
    assert.isTrue(yield* run("~/home.htm"));
    assert.deepEqual(launches, [
      ["/usr/bin/open", ["-b", "com.google.Chrome", yield* fs.realPath(html)]],
      ["/usr/bin/open", ["-b", "com.google.Chrome", yield* fs.realPath(htm)]],
    ]);
    exitCode = 1;
    assert.isFalse(yield* run(html));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
