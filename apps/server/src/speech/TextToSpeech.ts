import {
  CloudSpeechApiKey,
  SettingsSecretValue,
  TextToSpeechError,
  TextToSpeechRequest,
  isSecretReference,
  type SecretReference,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as ServerSettings from "../serverSettings.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";

const isRequest = Schema.is(TextToSpeechRequest);
const isApiKey = Schema.is(CloudSpeechApiKey);
const sameKey = Schema.toEquivalence(SettingsSecretValue);

export class TextToSpeech extends Context.Service<
  TextToSpeech,
  {
    readonly configured: Effect.Effect<{ readonly speechify: boolean }, ServerSettingsError>;
    readonly setKey: (
      key: Redacted.Redacted<string> | SecretReference | null,
    ) => Effect.Effect<void, ServerSettingsError>;
    readonly speak: (
      text: string,
    ) => Effect.Effect<Uint8Array, TextToSpeechError | ServerSettingsError>;
  }
>()("t3/speech/TextToSpeech") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const resolver = yield* SecretResolver.SecretResolver;
  const http = yield* HttpClient.HttpClient;
  const configured = settings.getSettings.pipe(
    Effect.map((value) => ({ speechify: Boolean(value.cloudSpeechCredentials.speechify) })),
  );
  const setKey = Effect.fn("TextToSpeech.setKey")(function* (
    key: Redacted.Redacted<string> | SecretReference | null,
  ) {
    yield* settings.updateSettings({
      cloudSpeechCredentials: {
        speechify: Redacted.isRedacted(key) ? Redacted.value(key) : (key ?? ""),
      },
    });
  });
  const speak = Effect.fn("TextToSpeech.speak")(
    function* (text: string) {
      const unavailable = () => new TextToSpeechError({ reason: "unavailable" });
      if (!isRequest({ text })) return yield* unavailable();
      const current = yield* settings.getSettings;
      const source = current.cloudSpeechCredentials.speechify;
      if (!source) return yield* new TextToSpeechError({ reason: "missing-key" });
      if (isSecretReference(source)) yield* resolver.invalidate([source]);
      const key = yield* requireSettingsSecret(resolver, source).pipe(Effect.mapError(unavailable));
      if (!isApiKey(key)) return yield* unavailable();
      const latest = (yield* settings.getSettings).cloudSpeechCredentials.speechify;
      if (!latest || !sameKey(source, latest)) return yield* unavailable();
      const escaped = text.replace(
        /[<>&"']/g,
        (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!,
      );
      const change = Math.round((current.readAloudRate - 1) * 100);
      const rate = `${change >= 0 ? "+" : ""}${change}%`;
      const response = yield* http
        .execute(
          HttpClientRequest.post("https://api.speechify.ai/v1/audio/stream").pipe(
            HttpClientRequest.bearerToken(Redacted.make(key)),
            HttpClientRequest.setHeader("Accept", "audio/mpeg"),
            HttpClientRequest.bodyJsonUnsafe({
              input: `<speak><prosody rate="${rate}">${escaped}</prosody></speak>`,
              voice_id: current.readAloudVoiceId,
              model: "simba-3.2",
            }),
          ),
        )
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.mapError(unavailable),
        );
      if (response.status < 200 || response.status >= 300)
        return yield* new TextToSpeechError({
          reason:
            response.status === 429
              ? "rate-limit"
              : [401, 402, 403].includes(response.status)
                ? "rejected-key"
                : "unavailable",
        });
      const bytes = new Uint8Array(yield* response.arrayBuffer.pipe(Effect.mapError(unavailable)));
      if (!bytes.length || !response.headers["content-type"]?.startsWith("audio/mpeg"))
        return yield* unavailable();
      return bytes;
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: "2 minutes",
          orElse: () => Effect.fail(new TextToSpeechError({ reason: "unavailable" })),
        }),
      ),
  );
  return TextToSpeech.of({ configured, setKey, speak });
});
export const layer = Layer.effect(TextToSpeech, make);
