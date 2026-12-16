import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { startDeepgramStream } from "../deepgramSpeechServer.ts";

const result = (transcript: string, is_final: boolean) => ({
  type: "Results",
  is_final,
  channel: { alternatives: [{ transcript }] },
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
    const pcm = socket.send.mock.calls[0]![0];
    expect(pcm).toBeInstanceOf(Uint8Array);
    expect(Array.from(pcm as Uint8Array)).toEqual([0, 64, 0, 128]);
    expect(socket.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
