// @effect-diagnostics nodeBuiltinImport:off -- Offline inference runs in a child of Electron main.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

type Request = { text: string; resolve: (suffix: string) => void };

// One generation in flight, at most one waiting. We never queue a backlog
// of keystrokes behind a cold model or keep a transcript in the process.
export function localSentence(app: string, home = NodeOS.homedir()) {
  const root = NodePath.join(home, ".slub/sentence-completion");
  const profile = NodePath.resolve(process.env.T3CODE_HOME || NodePath.join(home, ".slub"));
  const python = NodePath.join(root, "runtime/bin/python");
  const model = NodePath.join(root, "model");
  const helper = NodePath.join(app, "composerSentence.py");
  let active: Request | undefined;
  let waiting: Request | undefined;
  let current: ReturnType<typeof start> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
    const worker = current;
    current = undefined;
    worker?.kill();
    active?.resolve("");
    waiting?.resolve("");
    active = waiting = undefined;
  }
  function send(request: Request) {
    active = request;
    clearTimeout(timer);
    timer = setTimeout(stop, 30_000);
    current?.stdin.write(JSON.stringify(request.text) + "\n");
  }
  function start() {
    const worker = NodeChildProcess.spawn(python, ["-I", helper, model, profile], {
      env: {
        HOME: home,
        PATH: "/usr/bin:/bin",
        HF_HUB_OFFLINE: "1",
        HF_HUB_DISABLE_TELEMETRY: "1",
        TRANSFORMERS_OFFLINE: "1",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const stopped = () => {
      if (worker === current) stop();
    };
    worker.on("error", stopped);
    worker.stdin.on("error", stopped);
    worker.on("exit", stopped);
    NodeReadline.createInterface({ input: worker.stdout }).on("line", (line) => {
      if (current !== worker || !active) return;
      try {
        const result: unknown = JSON.parse(line);
        active.resolve(typeof result === "string" ? result : "");
      } catch {
        stop();
        return;
      }
      active = undefined;
      clearTimeout(timer);
      if (waiting) {
        send(waiting);
        waiting = undefined;
      } else timer = setTimeout(stop, 10 * 60_000);
    });
    return worker;
  }
  return {
    stop,
    complete(text: unknown): Promise<string> {
      if (typeof text !== "string" || text.length > 320 || /[\r\n]/.test(text))
        return Promise.resolve("");
      if (!current) {
        if (
          ![python, helper, NodePath.join(model, "model.safetensors")].every((file) =>
            NodeFS.existsSync(file),
          )
        )
          return Promise.resolve("");
        current = start();
      } else if (!text) return Promise.resolve("");
      return new Promise((resolve) => {
        if (!active) send({ text, resolve });
        else {
          waiting?.resolve("");
          waiting = { text, resolve };
        }
      });
    },
  };
}
