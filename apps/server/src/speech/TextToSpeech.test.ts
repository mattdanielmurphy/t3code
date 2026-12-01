import { it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import * as ServerSettings from "../serverSettings.ts";
import * as TextToSpeech from "./TextToSpeech.ts";

const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
const testLayer = TextToSpeech.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(settingsLayer),
  Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
);
it.effect("requires a key, escapes SSML, and requests raw MP3 with a signed rate", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } }),
    );
    const service = yield* TextToSpeech.TextToSpeech;
    expect(yield* Effect.flip(service.speak("Hello"))).toMatchObject({ reason: "missing-key" });
    expect(upstream).not.toHaveBeenCalled();
    yield* service.setKey(Redacted.make("fixture"));
    expect(yield* service.configured).toEqual({ speechify: true });
    expect(
      yield* service
        .speak('Hello <& "world">')
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    ).toEqual(new Uint8Array([1, 2, 3]));
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe("https://api.speechify.ai/v1/audio/stream");
    expect(new Headers(init?.headers).get("accept")).toBe("audio/mpeg");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({
      input: '<speak><prosody rate="+15%">Hello &lt;&amp; &quot;world&quot;&gt;</prosody></speak>',
      voice_id: "beatrice_32",
      model: "simba-3.2",
    });
    yield* service.setKey(null);
    expect(yield* service.configured).toEqual({ speechify: false });
  }).pipe(Effect.provide(testLayer)),
);
it.effect.each([
  [401, "rejected-key"],
  [402, "rejected-key"],
  [403, "rejected-key"],
  [429, "rate-limit"],
  [500, "unavailable"],
] as const)("maps Speechify status %s", ([status, reason]) =>
  Effect.gen(function* () {
    const service = yield* TextToSpeech.TextToSpeech;
    yield* service.setKey(Redacted.make("fixture"));
    const upstream = vi.fn<typeof fetch>(async () => new Response(null, { status }));
    expect(
      yield* Effect.flip(
        service.speak("Hello").pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
      ),
    ).toMatchObject({ reason });
  }).pipe(Effect.provide(testLayer)),
);
it.effect("caps input before upload and sends negative speed adjustments", () =>
  Effect.gen(function* () {
    const service = yield* TextToSpeech.TextToSpeech;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* service.setKey(Redacted.make("fixture"));
    yield* settings.updateSettings({ readAloudRate: 0.9 });
    const upstream = vi.fn<typeof fetch>(
      async () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } }),
    );
    yield* Effect.flip(
      service.speak("x".repeat(4001)).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    );
    expect(upstream).not.toHaveBeenCalled();
    yield* service.speak("Hello").pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(JSON.parse(String(upstream.mock.calls[0]![1]?.body)).input).toContain('rate="-10%"');
  }).pipe(Effect.provide(Layer.mergeAll(testLayer, settingsLayer))),
);
