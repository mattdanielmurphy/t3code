// @effect-diagnostics nodeBuiltinImport:off -- A fake helper process stands in for the Swift binary.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import { APPLE_SPEECH_LIVE } from "../appleSpeechLiveContract";
import { appleSpeechLiveHelper, registerAppleSpeechLive } from "../appleSpeechLiveMain";

// Echoes each stdin line as a tentative word, then a final line once stdin closes.
const FAKE_HELPER = `#!/bin/sh
[ "$1" = stream ] || exit 64
while IFS= read -r line; do printf '{"committed":"","tentative":"%s"}\\n' "$line"; done
printf '{"committed":"done %s","tentative":""}\\n' "$2"
`;

let dir = "";
let helper = "";
beforeAll(async () => {
  const root = NodePath.join(import.meta.dirname, "../tmp");
  await NodeFSP.mkdir(root, { recursive: true });
  dir = await NodeFSP.mkdtemp(NodePath.join(root, "apple-live-"));
  helper = NodePath.join(dir, "t3-apple-speech");
  await NodeFSP.writeFile(helper, FAKE_HELPER, { mode: 0o755 });
});
afterAll(async () => {
  await NodeFSP.rename(dir, NodePath.join(NodeOS.homedir(), ".Trash", dir.split("/").at(-1)!));
});

type Handler = (
  event: { sender: ReturnType<typeof fakeSender>["sender"] },
  ...args: unknown[]
) => unknown;

function setup(path: () => string | null = () => helper) {
  const handlers = new Map<string, Handler>();
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    on: (channel: string, handler: Handler) => handlers.set(channel, handler),
  };
  registerAppleSpeechLive(ipc as never, path);
  return (channel: string, sender: ReturnType<typeof fakeSender>["sender"], ...args: unknown[]) =>
    handlers.get(channel)!({ sender }, ...args);
}

function fakeSender(id: number) {
  const sent: unknown[][] = [];
  const done = Promise.withResolvers<boolean>();
  let destroyed = false;
  let onDestroyed = () => {};
  return {
    sent,
    done: done.promise,
    destroy: () => {
      destroyed = true;
      onDestroyed();
    },
    sender: {
      id,
      isDestroyed: () => destroyed,
      once: (_event: "destroyed", listener: () => void) => {
        onDestroyed = listener;
      },
      send: (channel: string, ...args: unknown[]) => {
        sent.push([channel, ...args]);
        if (channel === APPLE_SPEECH_LIVE.done) done.resolve(args[1] as boolean);
      },
    },
  };
}

const bytes = (text: string) => new Uint8Array(Buffer.from(text));

it("streams live words from the helper and finalizes when the audio ends", async () => {
  const call = setup();
  const window = fakeSender(1);
  const id = call(APPLE_SPEECH_LIVE.start, window.sender, "en-CA");
  expect(id).toEqual(expect.any(Number));
  call(APPLE_SPEECH_LIVE.feed, window.sender, id, bytes("hel"));
  call(APPLE_SPEECH_LIVE.feed, window.sender, id, bytes("lo\nworld\n"));
  call(APPLE_SPEECH_LIVE.feed, window.sender, 999, bytes("ignored\n"));
  call(APPLE_SPEECH_LIVE.end, window.sender, id);
  await expect(window.done).resolves.toBe(true);
  expect(window.sent).toEqual([
    [APPLE_SPEECH_LIVE.text, id, { committed: "", tentative: "hello" }],
    [APPLE_SPEECH_LIVE.text, id, { committed: "", tentative: "world" }],
    [APPLE_SPEECH_LIVE.text, id, { committed: "done en-CA", tentative: "" }],
    [APPLE_SPEECH_LIVE.done, id, true],
  ]);
});

it("kills the helper when stopped, replaced or its window closes", async () => {
  const call = setup();
  const stopped = fakeSender(2);
  const first = call(APPLE_SPEECH_LIVE.start, stopped.sender, "en-US");
  call(APPLE_SPEECH_LIVE.stop, stopped.sender, first);
  await expect(stopped.done).resolves.toBe(false);

  const replaced = fakeSender(3);
  const old = call(APPLE_SPEECH_LIVE.start, replaced.sender, "en-US");
  const next = call(APPLE_SPEECH_LIVE.start, replaced.sender, "en-US");
  expect(next).not.toBe(old);
  await expect(replaced.done).resolves.toBe(false);
  expect(replaced.sent).toContainEqual([APPLE_SPEECH_LIVE.done, old, false]);

  const closed = fakeSender(4);
  call(APPLE_SPEECH_LIVE.start, closed.sender, "en-US");
  closed.destroy();
  replaced.destroy();
  // The destroyed window gets nothing more; a fresh window proves the slot was freed.
  const reopened = fakeSender(4);
  const id = call(APPLE_SPEECH_LIVE.start, reopened.sender, "en-US");
  call(APPLE_SPEECH_LIVE.end, reopened.sender, id);
  await expect(reopened.done).resolves.toBe(true);
  expect(closed.sent).toEqual([]);
});

it("does not start without a helper or with an unsafe locale", () => {
  const window = fakeSender(5);
  expect(setup(() => null)(APPLE_SPEECH_LIVE.start, window.sender, "en-US")).toBeNull();
  expect(setup()(APPLE_SPEECH_LIVE.start, window.sender, "en US; rm")).toBeNull();
  expect(setup()(APPLE_SPEECH_LIVE.start, window.sender, 42)).toBeNull();
});

it("finds the helper only on macOS 26 or later", () => {
  expect(appleSpeechLiveHelper("/app", "darwin", "25.1.0", ["/missing", helper])).toBe(helper);
  expect(appleSpeechLiveHelper("/app", "darwin", "24.6.0", [helper])).toBeNull();
  expect(appleSpeechLiveHelper("/app", "linux", "25.1.0", [helper])).toBeNull();
  expect(appleSpeechLiveHelper("/app", "darwin", "25.1.0", ["/missing"])).toBeNull();
});
