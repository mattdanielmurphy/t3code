// @effect-diagnostics nodeBuiltinImport:off -- A synchronous preload probe and one backpressured stdin pipe span multiple IPC calls.
import { spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DictationArchivePacket } from "@t3tools/contracts";

type Result = "ok" | "low" | "error";

// This is strictly local, opt-in, and has no configurable command or output path in the renderer.
export function archiveEnabled(home = homedir()) {
  if (process.platform !== "darwin") return false;
  const marker = join(home, "Library/Application Support/Slub Dictation/Archive/enabled");
  try {
    const info = lstatSync(marker);
    return info.isFile() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function openWriter(home: string) {
  const child = spawn(
    join(home, ".bun/bin/bun"),
    ["--no-env-file", join(home, "projects/slub-dictation/archive/cli.ts"), "receive"],
    {
      cwd: home,
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 300_000,
    },
  );
  // Never forward process errors, PCM or text into telemetry.
  const result = new Promise<Result>((resolve) => {
    child.on("error", () => resolve("error"));
    child.stdin.on("error", () => resolve("error"));
    child.on("close", (code) => resolve(code === 0 ? "ok" : code === 2 ? "low" : "error"));
  });
  return {
    write: (value: string | Uint8Array) =>
      new Promise<Result>((resolve) => {
        child.stdin.write(value, (error) => resolve(error ? "error" : "ok"));
      }),
    cancel: () => {
      child.kill();
    },
    finish: () => {
      child.stdin.end();
      return result;
    },
    result,
  };
}

// Serial within a window. Keep only a bounded block in flight, even for multi-hour recordings.
export function createArchiveTransport(home = homedir()) {
  const writers = new Map<number, ReturnType<typeof openWriter>>();
  return async (sender: number, packet: DictationArchivePacket): Promise<Result> => {
    const current = writers.get(sender);
    if (packet.kind === "begin") {
      current?.cancel();
      if (
        !archiveEnabled(home) ||
        typeof packet.metadata !== "string" ||
        packet.metadata.length > 2_000_000 ||
        /[\r\n]/.test(packet.metadata)
      )
        return "error";
      const writer = openWriter(home);
      writers.set(sender, writer);
      void writer.result.then(() => {
        if (writers.get(sender) === writer) writers.delete(sender);
      });
      return writer.write(packet.metadata + "\n");
    }
    if (!current) return "error";
    switch (packet.kind) {
      case "audio":
        if (!(packet.pcm instanceof Uint8Array) || packet.pcm.byteLength > 1024 * 1024)
          return "error";
        return current.write(packet.pcm);
      case "finish":
        return current.finish();
      case "cancel":
        current.cancel();
        return "ok";
      default:
        return "error";
    }
  };
}
