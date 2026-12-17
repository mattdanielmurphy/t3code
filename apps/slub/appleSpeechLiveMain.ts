// @effect-diagnostics nodeBuiltinImport:off -- Electron main-process IPC around a native helper.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as Electron from "electron";
import { APPLE_SPEECH_LIVE } from "./appleSpeechLiveContract.ts";

const LOCALE = /^[A-Za-z0-9_-]{1,64}$/;
// About two minutes of audio waiting on a first-time model download; past that the preview gives up.
const MAX_QUEUED_BYTES = 16_000 * 4 * 120;

/** Live mode needs SpeechTranscriber: macOS 26 (Darwin 25) or later and the bundled helper. */
export function appleSpeechLiveHelper(
  appPath: string,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Electron main, outside the Effect runtime.
  platform = process.platform,
  release = NodeOS.release(),
  candidates: readonly string[] = [
    NodePath.join(process.resourcesPath, "apple-speech", "t3-apple-speech"),
    // oxlint-disable-next-line t3code/no-global-process-runtime -- The helper is built for the host architecture.
    NodePath.join(appPath, "native/apple-speech/build", process.arch, "t3-apple-speech"),
  ],
): string | null {
  if (platform !== "darwin" || Number.parseInt(release, 10) < 25) return null;
  return candidates.find((path) => NodeFS.existsSync(path)) ?? null;
}

/**
 * Streams microphone PCM from a window into the Apple Speech helper and sends back its live words.
 * One session per window; the final transcript still comes from the chosen destination.
 */
export function registerAppleSpeechLive(
  ipc: Pick<Electron.IpcMain, "handle" | "on">,
  helper: () => string | null,
) {
  const sessions = new Map<
    number,
    { readonly id: number; readonly child: NodeChildProcess.ChildProcess }
  >();
  const watched = new Set<number>();
  let nextId = 1;
  const stop = (owner: number, id?: number) => {
    const session = sessions.get(owner);
    if (!session || (id !== undefined && session.id !== id)) return;
    sessions.delete(owner);
    session.child.kill();
  };

  ipc.handle(APPLE_SPEECH_LIVE.start, (event, locale: unknown) => {
    const path = helper();
    if (!path || typeof locale !== "string" || !LOCALE.test(locale)) return null;
    const sender = event.sender;
    const owner = sender.id;
    stop(owner);
    if (!watched.has(owner)) {
      watched.add(owner);
      sender.once("destroyed", () => {
        watched.delete(owner);
        stop(owner);
      });
    }
    const id = nextId++;
    const child = NodeChildProcess.spawn(path, ["stream", locale], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    sessions.set(owner, { id, child });
    let pending = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const { committed, tentative } = JSON.parse(line) as Record<string, unknown>;
          if (
            typeof committed === "string" &&
            typeof tentative === "string" &&
            !sender.isDestroyed()
          )
            sender.send(APPLE_SPEECH_LIVE.text, id, { committed, tentative });
        } catch {}
      }
    });
    // Writing after the helper exits fails with EPIPE; the close handler reports the outcome.
    child.stdin?.on("error", () => {});
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      if (sessions.get(owner)?.id === id) sessions.delete(owner);
      if (!sender.isDestroyed()) sender.send(APPLE_SPEECH_LIVE.done, id, ok);
    };
    child.once("error", () => finish(false));
    child.once("close", (code) => finish(code === 0));
    return id;
  });

  ipc.on(APPLE_SPEECH_LIVE.feed, (event, id: unknown, pcm: unknown) => {
    const session = sessions.get(event.sender.id);
    const stdin = session && session.id === id ? session.child.stdin : null;
    if (!stdin?.writable || !ArrayBuffer.isView(pcm)) return;
    if (stdin.writableLength > MAX_QUEUED_BYTES) return stop(event.sender.id);
    stdin.write(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  });
  ipc.on(APPLE_SPEECH_LIVE.end, (event, id: unknown) => {
    const session = sessions.get(event.sender.id);
    if (session && session.id === id) session.child.stdin?.end();
  });
  ipc.on(APPLE_SPEECH_LIVE.stop, (event, id: unknown) => {
    if (typeof id === "number") stop(event.sender.id, id);
  });
}
