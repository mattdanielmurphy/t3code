import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";
import { getHostEnvironmentId } from "./localEnvironment.ts";

export const openHtmlInChrome = makeIpcMethod({
  channel: IpcChannels.OPEN_HTML_IN_CHROME_CHANNEL,
  payload: Schema.Struct({ environmentId: Schema.String, path: Schema.String }),
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.openHtmlInChrome")(function* (input) {
    const { platform, path, homeDirectory } = yield* DesktopEnvironment.DesktopEnvironment;
    if (platform !== "darwin") return false;
    const isHtml = (file: string) => /^\.html?$/i.test(path.extname(file));
    const absolutePath = input.path.startsWith("~/")
      ? path.join(homeDirectory, input.path.slice(2))
      : input.path;
    if (
      !absolutePath.startsWith("/") ||
      absolutePath.startsWith("//") ||
      absolutePath.includes("\0") ||
      !isHtml(absolutePath)
    ) {
      return false;
    }
    if (input.environmentId !== (yield* getHostEnvironmentId.handler(undefined))) return false;

    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.realPath(absolutePath).pipe(Effect.orElseSucceed(() => null));
    if (file === null || !isHtml(file)) return false;
    const stat = yield* fs.stat(file).pipe(Effect.orElseSucceed(() => null));
    if (stat?.type !== "File") return false;

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command = ChildProcess.make("/usr/bin/open", ["-b", "com.google.Chrome", file], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      forceKillAfter: "1 second",
    });
    return yield* spawner.exitCode(command).pipe(
      Effect.timeout("10 seconds"),
      Effect.map((code) => code === 0),
      Effect.orElseSucceed(() => false),
    );
  }),
});
