// @effect-diagnostics nodeBuiltinImport:off -- Test tooling runs outside an Effect runtime.
import {
  CLOUD_SPEECH_LABELS,
  CloudSpeechProvider,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  EnvironmentId,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, it, vi } from "vite-plus/test";
import * as SecretResolver from "../../../packages/secret-provider-core/src/server/SecretResolver.ts";
import * as CloudSpeech from "../../server/src/speech/CloudSpeech.ts";
import * as ServerSettingsModule from "../../server/src/serverSettings.ts";
import { checkSlubDictation } from "../slubDictationHealth.ts";
import {
  slubDictationFailure,
  slubDictationUrl,
  startSlubDictationStream,
} from "../slubDictationServer.ts";

// Type checking reads upstream contracts, which lack the build-time Slub Dictation edits.
const SLUB = "slub" as "openai";
const isDestination = Schema.is(VoiceTranscriptionDestination);
const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);
const options = {
  ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  speechLanguage: "en",
  speechRemoveFillerWords: true,
  speechCorrectionWord: "scratch that",
  speechCustomWords: [{ term: "Kristy", aliases: ["Christie"] }],
};
const pcm = () => new Uint8Array(new Float32Array([0, 0.5]).buffer);
const makeService = () =>
  CloudSpeech.CloudSpeech.pipe(
    Effect.provide(
      CloudSpeech.layer.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ServerSettingsModule.ServerSettingsService.layerTest()),
        Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
      ),
    ),
  );

it("offers Slub Dictation as a cloud provider and drops Deepgram", () => {
  expect(CloudSpeechProvider.literals).toContain("slub");
  expect(CloudSpeechProvider.literals).not.toContain("deepgram");
  expect(CLOUD_SPEECH_LABELS).toHaveProperty("slub", "Slub Dictation");
  expect(
    isDestination({
      kind: "cloud",
      provider: "slub",
      environmentId: decodeEnvironmentId("slub-test"),
    }),
  ).toBe(true);
});

it("asks the relay for its own words, clean-up and language", () => {
  const live = slubDictationUrl(options, "live");
  expect(live.origin).toBe("wss://vps.mattmurphy.ca");
  expect(live.pathname).toBe("/slub-dictation/v1/live");
  expect(live.searchParams.getAll("keyterm")).toContain("Kristy");
  expect(live.searchParams.get("cleanup")).toBe("dictation");
  expect(live.searchParams.get("language")).toBe("en");
  expect(live.searchParams.has("prompt")).toBe(false);
  const batch = slubDictationUrl({ ...options, speechRemoveFillerWords: false }, "transcribe");
  expect(batch.toString()).toMatch(
    /^https:\/\/vps\.mattmurphy\.ca\/slub-dictation\/v1\/transcribe\?/,
  );
  expect(batch.searchParams.get("cleanup")).toBe("none");
  expect(batch.searchParams.get("prompt")).toContain("Uncensored word-for-word transcript");
});

it("maps the relay's errors to plain reasons", () => {
  const engines = (code: string) =>
    JSON.stringify({ error: { code: "engines_failed", engines: [{ engine: "groq", code }] } });
  expect(slubDictationFailure(401, "{}")).toBe("rejected-key");
  expect(slubDictationFailure(503, "{}")).toBe("rate-limit");
  expect(slubDictationFailure(502, engines("out_of_credit"))).toBe("out-of-credit");
  expect(slubDictationFailure(502, engines("rate_limited"))).toBe("rate-limit");
  expect(slubDictationFailure(502, engines("timeout"))).toBe("unavailable");
  expect(slubDictationFailure(500, "not json")).toBe("unavailable");
});

it("streams words, sends finish, and keeps the app's aliases on the final text", async () => {
  class Socket extends EventTarget {
    static readonly OPEN = 1;
    readonly readyState = Socket.OPEN;
    readonly bufferedAmount = 0;
    readonly send = vi.fn((data: unknown) => {
      if (data === '{"type":"finish"}')
        this.receive({ type: "done", text: "Hi Christie, the new words." });
    });
    readonly close = vi.fn();
    receive(data: unknown) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
    }
    constructor(url: string, init: { headers: { Authorization: string } }) {
      super();
      expect(url).toMatch(/^wss:\/\/vps\.mattmurphy\.ca\/slub-dictation\/v1\/live\?/);
      expect(url).not.toContain("fixture");
      expect(init.headers.Authorization).toBe("Bearer fixture");
      socket = this;
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
  }
  let socket!: Socket;
  vi.stubGlobal("WebSocket", Socket);
  try {
    const [interim, final] = await Effect.runPromise(
      Effect.gen(function* () {
        const stream = yield* startSlubDictationStream("fixture", options);
        const bytes = new Uint8Array(new Float32Array([0.5, -1]).buffer);
        socket.receive({ type: "ready" });
        socket.receive({
          type: "words",
          text: "Hi Christie, the",
          committed: "Hi Christie,",
          tentative: "the",
          final: false,
        });
        const interim = yield* stream.feed(bytes);
        const final = yield* stream.finish;
        return [interim.text, final] as const;
      }).pipe(Effect.scoped),
    );
    expect(interim).toEqual({ committed: "Hi Kristy,", tentative: "the" });
    expect(final).toBe("Hi Kristy, the new words.");
    const sent = socket.send.mock.calls[0]![0];
    expect(Array.from(sent as Uint8Array)).toEqual([0, 64, 0, 128]);
    expect(socket.send.mock.calls.at(-1)![0]).toBe('{"type":"finish"}');
    expect(socket.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["error", "premature completion"])("recovers locally on relay %s", async (reason) => {
  class Socket extends EventTarget {
    static readonly OPEN = 1;
    readonly readyState = Socket.OPEN;
    readonly send = vi.fn((data: unknown) => {
      if (reason === "error" ? data === '{"type":"finish"}' : typeof data !== "string")
        this.dispatchEvent(
          new MessageEvent("message", {
            data: JSON.stringify(
              reason === "error"
                ? { type: "error", error: { code: "engines_failed" } }
                : { type: "done", text: "truncated" },
            ),
          }),
        );
    });
    readonly close = vi.fn();
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  try {
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const stream = yield* startSlubDictationStream("fixture", options);
        yield* stream.feed(new Uint8Array(new Float32Array([0.1]).buffer));
        return yield* stream.finish;
      }).pipe(Effect.scoped),
    );
    expect(exit._tag).toBe("Failure");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends a recording to the relay with only the app token", async () => {
  const upstream = vi.fn<typeof fetch>(async () =>
    Response.json({ text: "Hi Christie.", engine: "groq", seconds: 1 }),
  );
  const text = await Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* makeService();
      yield* service.setKey(SLUB, Redacted.make("app-token"));
      expect(yield* service.configured).toMatchObject({ slub: true });
      return yield* service
        .transcribe(SLUB, pcm(), options)
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    }),
  );
  expect(text).toBe("Hi Kristy.");
  const [url, init] = upstream.mock.calls[0]!;
  expect(String(url)).toMatch(/^https:\/\/vps\.mattmurphy\.ca\/slub-dictation\/v1\/transcribe\?/);
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer app-token");
  expect(new Headers(init?.headers).get("content-type")).toBe("audio/wav");
});

it("reports the relay's out-of-credit answer plainly", async () => {
  const upstream = vi.fn<typeof fetch>(async () =>
    Response.json(
      {
        error: {
          code: "engines_failed",
          message: "x",
          engines: [{ engine: "groq", code: "out_of_credit" }],
        },
      },
      { status: 502 },
    ),
  );
  const error = await Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* makeService();
      yield* service.setKey(SLUB, Redacted.make("app-token"));
      return yield* service
        .transcribe(SLUB, pcm(), options)
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
    }),
  );
  expect(error.message).toContain("Slub Dictation is out of credit");
});

it("reads the relay's health without a token", async () => {
  const ok = vi.fn<typeof fetch>(async () =>
    Response.json({ ok: true, service: "slub-dictation" }),
  );
  expect(await checkSlubDictation(undefined, ok)).toEqual({ ok: true });
  const noKey = vi.fn<typeof fetch>(async () =>
    Response.json({ ok: false, service: "slub-dictation" }),
  );
  expect(await checkSlubDictation(undefined, noKey)).toEqual({ ok: false, reason: "no-engine" });
  const down = vi.fn<typeof fetch>(async () => new Response("Bad Gateway", { status: 502 }));
  expect(await checkSlubDictation(undefined, down)).toEqual({ ok: false, reason: "offline" });
  const network = vi.fn<typeof fetch>(async () => {
    throw new TypeError("fetch failed");
  });
  expect(await checkSlubDictation(undefined, network)).toEqual({ ok: false, reason: "offline" });
});
