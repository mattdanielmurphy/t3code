import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { createDeepgramTranscript, startDeepgramStream } from "../deepgramSpeechServer.ts";

const result = (transcript: string, is_final: boolean) => ({
  type: "Results",
  is_final,
  channel: { alternatives: [{ transcript }] },
});

it("ignores replayed time ranges but keeps the same words spoken twice", () => {
  const stream = createDeepgramTranscript(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
  stream.receive({ ...result("yes", true), start: 0, duration: 1 });
  stream.receive({ ...result("yes", true), start: 0, duration: 1 });
  stream.receive({ ...result("yesterday", false), start: 0, duration: 0.75 });
  expect(stream.finish()).toBe("yes");
  stream.receive({ ...result("yes", true), start: 1, duration: 1 });
  expect(stream.finish()).toBe("yes yes");
});

it("streams interim words, replaces interim text, and commits each final result once", async () => {
  class Socket extends EventTarget {
    static readonly OPEN = 1;
    readonly readyState = Socket.OPEN;
    readonly bufferedAmount = 0;
    readonly send = vi.fn((data: unknown) => {
      if (typeof data === "string") {
        this.receive(result("new words.", true));
        this.receive({ type: "Metadata" });
      }
    });
    readonly close = vi.fn();
    receive(data: unknown) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
    }
    constructor(url: string, options: { headers: { Authorization: string } }) {
      super();
      expect(url).toMatch(/^wss:\/\/api\.deepgram\.com\/v1\/listen\?/);
      expect(url).not.toContain("fixture");
      expect(options.headers.Authorization).toBe("Token fixture");
      socket = this;
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
  }
  let socket!: Socket;
  vi.stubGlobal("WebSocket", Socket);
  try {
    const [interim, updated, final] = await Effect.runPromise(
      Effect.gen(function* () {
        const stream = yield* startDeepgramStream("fixture", DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
        const bytes = new Uint8Array(new Float32Array([0.5, -1]).buffer);
        socket.receive(result("first", false));
        const interim = yield* stream.feed(bytes);
        socket.receive(result("First sentence.", true));
        socket.receive(result("new", false));
        const updated = yield* stream.feed(bytes);
        const final = yield* stream.finish;
        return [interim.text, updated.text, final] as const;
      }).pipe(Effect.scoped),
    );
    expect(interim).toEqual({ committed: "", tentative: "first" });
    expect(updated).toEqual({ committed: "First sentence.", tentative: "new" });
    expect(final).toBe("First sentence. new words.");
    const packet = socket.send.mock.calls[0]![0] as Uint8Array;
    expect(Array.from(new Int16Array(packet.buffer))).toEqual([16_384, -32_768]);
    expect(socket.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
