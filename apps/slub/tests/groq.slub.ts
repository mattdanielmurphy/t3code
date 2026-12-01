// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import { expect, it, vi } from "vite-plus/test";
import {
  CLOUD_SPEECH_LABELS,
  CloudSpeechProvider,
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  EnvironmentId,
  ServerSettings,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as SecretResolver from "../../../packages/secret-provider-core/src/server/SecretResolver.ts";
import * as CloudSpeech from "../../server/src/speech/CloudSpeech.ts";
import * as ServerSettingsModule from "../../server/src/serverSettings.ts";
import { buildTranscriptionPostProcessingPrompt } from "../../server/src/textGeneration/TranscriptionPostProcessing.ts";
import { isGroqRateLimit, withGroqFallback } from "../groqFallback";
import { whisperVerbatimPrompt } from "../whisperPrompt";

// Type checking reads upstream contracts, which lack the build-time Groq edits.
const isDestination = Schema.is(VoiceTranscriptionDestination);
const decodeEnvironmentId = Schema.decodeSync(EnvironmentId);
const decodeSettings = Schema.decodeSync(ServerSettings);
const GROQ = "groq" as "openai";
const pcm = () => new Uint8Array(new Float32Array([0, 0.5]).buffer);
const options = { ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, speechLanguage: "en" };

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

it("adds Groq to the contracts, first in the Settings picker", () => {
  expect(CloudSpeechProvider.literals[0]).toBe("groq");
  expect(CLOUD_SPEECH_LABELS).toHaveProperty("groq", "Groq Whisper");
  expect(
    isDestination({
      kind: "cloud",
      provider: "groq",
      environmentId: decodeEnvironmentId("slub-test"),
    }),
  ).toBe(true);
  expect(decodeSettings({}).cloudSpeechCredentials).toMatchObject({ groq: "" });
});

it("sends Groq audio to whisper-large-v3-turbo as OpenAI-style multipart with its own key", async () => {
  const upstream = vi.fn<typeof fetch>(async () => Response.json({ text: "hello, fucking world" }));
  const text = await Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* makeService();
      yield* service.setKey(GROQ, Redacted.make("gsk_test"));
      expect(yield* service.configured).toEqual({
        groq: true,
        openai: false,
        xai: false,
        openrouter: false,
      });
      return yield* service
        .transcribe(GROQ, pcm(), {
          ...options,
          speechHints: ["Server"],
          speechCustomWords: [{ term: "T3 Code", aliases: [] }],
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    }),
  );
  expect(text).toBe("hello, fucking world");
  const [url, init] = upstream.mock.calls[0]!;
  expect(String(url)).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer gsk_test");
  const form = init?.body as FormData;
  expect(form.get("model")).toBe("whisper-large-v3-turbo");
  expect(form.get("language")).toBe("en");
  // Whisper has no vocabulary-hint fields (sending xAI's or OpenAI's would be rejected); it takes
  // the words in `prompt`.
  expect([...form.keys()].sort()).toEqual(["file", "language", "model", "prompt"]);
  expect([...form.keys()].at(-1)).toBe("file");
  const prompt = String(form.get("prompt"));
  expect(prompt).toContain("Uncensored word-for-word transcript");
  expect(prompt).toContain("fucking");
  expect(prompt).not.toMatch(/\w\*+/);
  expect(prompt).toContain("Server, T3 Code");
});

it("keeps Groq's prompt inside its 224-token limit and in the audio's language", () => {
  const many = Array.from({ length: 100 }, (_, index) => `customword${index}`);
  const long = whisperVerbatimPrompt(many, "en");
  // Counted as one token per character, far above any real tokenizer, so this has headroom.
  expect(long.length / 2).toBeLessThanOrEqual(224);
  expect(long).toContain("customword0");
  expect(long).not.toContain("customword99");
  expect(whisperVerbatimPrompt([], "en")).toContain("swear words are written out in full");
  expect(whisperVerbatimPrompt(["Slub"], "fr")).toBe("Names and terms: Slub.");
  expect(whisperVerbatimPrompt([], "fr")).toBe("");
});

it("sends the same prompt to OpenRouter's Whisper fallback", async () => {
  const upstream = vi.fn<typeof fetch>(async (input) =>
    String(input).includes("/models")
      ? Response.json({ data: [{ id: "openai/whisper-large-v3" }] })
      : Response.json({ text: "hello, fucking world" }),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* makeService();
      yield* service.setKey("openrouter", Redacted.make("sk-or-test"));
      return yield* service
        .transcribe(
          "openrouter",
          pcm(),
          { ...options, speechCustomWords: [{ term: "T3 Code", aliases: [] }] },
          "openai/whisper-large-v3",
        )
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    }),
  );
  const [, init] = upstream.mock.calls.find(([input]) => !String(input).includes("/models"))!;
  const body = JSON.parse(
    typeof init?.body === "string" ? init.body : new TextDecoder().decode(init?.body as Uint8Array),
  );
  expect(body.model).toBe("openai/whisper-large-v3");
  expect(body.prompt).toContain("Uncensored word-for-word transcript");
  expect(body.prompt).toContain("T3 Code");
});

it("reports Groq's HTTP 429 as the rate-limit error the client falls back on", async () => {
  const upstream = vi.fn<typeof fetch>(async () => new Response("slow down", { status: 429 }));
  const error = await Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* makeService();
      yield* service.setKey(GROQ, Redacted.make("gsk_test"));
      return yield* Effect.flip(
        service
          .transcribe(GROQ, pcm(), options)
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
      );
    }),
  );
  expect(error).toMatchObject({ provider: "groq", reason: "rate-limit" });
  expect(isGroqRateLimit(error)).toBe(true);
  expect(isGroqRateLimit(new Error("Groq couldn’t transcribe this recording."))).toBe(false);
  expect(isGroqRateLimit(null)).toBe(false);
});

const rateLimit = Object.assign(new Error(), {
  message: "Groq reached a usage limit. Check the account's quota or try again later.",
});

it("falls back to OpenRouter on a Groq rate limit when an OpenRouter key is saved", async () => {
  const onFallback = vi.fn();
  const fallback = vi.fn(async () => "from openrouter");
  const text = await withGroqFallback({
    provider: "groq",
    primary: async () => Promise.reject(rateLimit),
    openRouterSaved: async () => true,
    fallback,
    onFallback,
  });
  expect(text).toBe("from openrouter");
  expect(fallback).toHaveBeenCalledOnce();
  expect(onFallback).toHaveBeenCalledOnce();
});

it("keeps the Groq error when there is nothing valid to fall back to", async () => {
  const fallback = vi.fn(async () => "nope");
  const run = (input: { provider: string; error: Error; saved: boolean }) =>
    withGroqFallback({
      provider: input.provider,
      primary: async () => Promise.reject(input.error),
      openRouterSaved: async () => input.saved,
      fallback,
      onFallback: () => undefined,
    });
  await expect(run({ provider: "groq", error: rateLimit, saved: false })).rejects.toBe(rateLimit);
  const other = new Error("Groq rejected this API key.");
  await expect(run({ provider: "groq", error: other, saved: true })).rejects.toBe(other);
  await expect(run({ provider: "openai", error: rateLimit, saved: true })).rejects.toBe(rateLimit);
  expect(fallback).not.toHaveBeenCalled();
  await expect(
    withGroqFallback({
      provider: "groq",
      primary: async () => "fine",
      openRouterSaved: async () => true,
      fallback,
      onFallback: () => undefined,
    }),
  ).resolves.toBe("fine");
});

it("keeps profanity in every cleanup prompt", () => {
  expect(DEFAULT_SPEECH_POST_PROCESSING_PROMPT).toContain("Preserve profanity");
  const prompt = buildTranscriptionPostProcessingPrompt("Clean this.", "damn it", {
    text: "",
    selection: { start: 0, end: 0 },
  });
  expect(prompt).toContain("Preserve profanity and offensive language verbatim");
  expect(prompt.trimEnd().endsWith("redacted in the source transcript.")).toBe(true);
});
