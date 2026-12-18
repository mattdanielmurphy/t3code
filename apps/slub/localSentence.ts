// @effect-diagnostics nodeBuiltinImport:off -- Offline inference runs in a child of Electron main.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import { spellingMemory } from "./spellingMemory";
import { techWords } from "./techWords";

type Request = { text: string; resolve: (suffix: string) => void };

// One generation in flight, at most one waiting. We never queue a backlog
// of keystrokes behind a cold model or keep a transcript in the process.
export function localSentence(app: string, home = NodeOS.homedir()) {
  const root = NodePath.join(home, ".slub/sentence-completion");
  const profile = NodePath.resolve(process.env.T3CODE_HOME || NodePath.join(home, ".slub"));
  const python = NodePath.join(root, "runtime/bin/python");
  const larger = NodePath.join(root, "model-1.7b");
  const model = NodeFS.existsSync(NodePath.join(larger, "model.safetensors"))
    ? larger
    : NodePath.join(root, "model");
  const helper = NodePath.join(app, "composerSentence.py");
  const inference = lineWorker(
    home,
    python,
    ["-I", helper, model, profile],
    [helper, NodePath.join(model, "model.safetensors")],
  );
  const spelling = lineWorker(home, NodePath.join(app, "ComposerSpelling"), [], []);
  // What this profile has taught Slub. A test or source launch has its own home, so it never reads
  // the installed app's words, and only the installed app's own profile may teach the Mac: the
  // Mac's dictionary belongs to the person, not to a profile.
  const memory = spellingMemory(NodePath.join(profile, "spelling.json"), techWords);
  const teachesMac = profile === NodePath.join(home, ".slub");
  const known = (word: unknown): word is string =>
    typeof word === "string" && /^[a-z]{3,24}$/.test(word);
  return {
    complete: inference.complete,
    correct(word: unknown) {
      if (word === "") return spelling.complete(word);
      // A word the person put back, a learned word or a tech word is never changed.
      return known(word) && !memory.leaves(word) ? spelling.complete(word) : Promise.resolve("");
    },
    /**
     * `putBack`: the person restored a word Slub had changed. `used`: they finished typing a word.
     * `undo`: they took back a teaching. The answer says what the Mac's dictionary must do, if
     * anything; the caller owns that dictionary.
     */
    remember(action: unknown, word: unknown): { learn?: string; unlearn?: string } {
      if (!known(word)) return {};
      if (action === "putBack") memory.putBack(word);
      else if (action === "used" && memory.used(word)) return teachesMac ? { learn: word } : {};
      else if (action === "undo" && memory.decline(word))
        return teachesMac ? { unlearn: word } : {};
      return {};
    },
    teachesMac,
    stop() {
      spelling.stop();
      inference.stop();
    },
  };
}

function lineWorker(home: string, executable: string, args: string[], files: string[]) {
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
    const worker = NodeChildProcess.spawn(executable, args, {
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
        if (![executable, ...files].every((file) => NodeFS.existsSync(file)))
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
