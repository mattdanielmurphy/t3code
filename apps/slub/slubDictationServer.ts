import * as NodeSocket from "@effect/platform-node/NodeSocket";
import type { SpeechStreamText, SpeechTranscriptionOptions } from "@t3tools/contracts";
import { cloudSpeechLanguages, effectiveSpeechLanguage } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import {
  decodeSpeechPcm,
  SpeechOperationError,
  type SpeechStream,
} from "../server/src/speech/SpeechService.ts";
import { applySpeechAliases, speechRecognitionWords } from "../server/src/speech/customWords.ts";
import { removeSpeechFillerWords } from "../server/src/speech/fillerWords.ts";
import { whisperVerbatimPrompt } from "./whisperPrompt.ts";

/**
 * Slub Dictation (~/projects/slub-dictation): one relay that holds the only Deepgram and Groq keys
 * for every Slub app. Slub Code keeps just its app token, saved like any other speech key.
 * Live words go over a WebSocket; a saved recording is one POST. Fillers are removed by the
 * relay; aliases and the correction word stay here, because they are this app's settings.
 */
export const SLUB_DICTATION_URL =
  process.env.SLUB_DICTATION_URL?.replace(/\/+$/, "") || "https://vps.mattmurphy.ca/slub-dictation";

export function slubDictationUrl(
  options: SpeechTranscriptionOptions,
  route: "live" | "transcribe",
  base = SLUB_DICTATION_URL,
) {
  const destination = new URL(`${base}/v1/${route}`);
  if (route === "live") destination.protocol = destination.protocol === "http:" ? "ws:" : "wss:";
  const language = effectiveSpeechLanguage(cloudSpeechLanguages, options.speechLanguage);
  const words = speechRecognitionWords(
    options.speechHints,
    options.speechCustomWords.map(({ term }) => term),
  );
  destination.searchParams.set("cleanup", options.speechRemoveFillerWords ? "dictation" : "none");
  destination.searchParams.set("language", language);
  for (const term of words.slice(0, 100)) destination.searchParams.append("keyterm", term);
  // Groq Whisper (the relay's first batch engine) masks swear words without this sample.
  if (route === "transcribe")
    destination.searchParams.set("prompt", whisperVerbatimPrompt(words, language));
  return destination;
}

/** The relay's own result; `engine` and `seconds` are informational. */
export const SlubDictationResult = Schema.Struct({ text: Schema.String });

/** The relay's error body, read only for its code (never shown raw). */
const SlubDictationError = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    engines: Schema.optionalKey(Schema.Array(Schema.Struct({ code: Schema.String }))),
  }),
});
const decodeError = Schema.decodeUnknownOption(Schema.fromJsonString(SlubDictationError));

/** Maps the relay's HTTP answer to the app's cloud speech error reasons. */
export function slubDictationFailure(
  status: number,
  body: string,
): "rejected-key" | "rate-limit" | "out-of-credit" | "unavailable" {
  if (status === 401 || status === 403) return "rejected-key";
  if (status === 429 || status === 503) return "rate-limit";
  const parsed = decodeError(body);
  const codes =
    parsed._tag === "Some" ? (parsed.value.error.engines ?? []).map(({ code }) => code) : [];
  if (codes.includes("out_of_credit")) return "out-of-credit";
  if (codes.length > 0 && codes.every((code) => code === "rate_limited")) return "rate-limit";
  return "unavailable";
}

function corrector(options: SpeechTranscriptionOptions) {
  return (text: string) => {
    const aliases = applySpeechAliases(text, options.speechCustomWords);
    // The relay already drops fillers; this pass applies the correction word ("scratch that").
    return options.speechRemoveFillerWords
      ? removeSpeechFillerWords(aliases, options.speechLanguage, options.speechCorrectionWord)
      : aliases;
  };
}

/** Applies Slub Code's own aliases and correction word to a relay transcript. */
export function correctSlubDictation(text: string, options: SpeechTranscriptionOptions) {
  return corrector(options)(text).trim();
}

const Words = Schema.Struct({
  type: Schema.Literal("words"),
  committed: Schema.String,
  tentative: Schema.String,
});
const Done = Schema.Struct({ type: Schema.Literal("done"), text: Schema.String });
const decodeWords = Schema.decodeUnknownOption(Words);
const decodeDone = Schema.decodeUnknownOption(Done);

export function createSlubDictationTranscript(options: SpeechTranscriptionOptions) {
  const correct = corrector(options);
  let committed = "";
  let tentative = "";
  let revision = 0;
  return {
    receive(data: unknown) {
      const words = decodeWords(data);
      if (words._tag === "None") return;
      if (words.value.committed === committed && words.value.tentative === tentative) return;
      committed = words.value.committed;
      tentative = words.value.tentative;
      revision++;
    },
    snapshot(since?: number): { revision: number; text: SpeechStreamText | null } {
      return {
        revision,
        text:
          revision === since
            ? null
            : { committed: correct(committed), tentative: correct(tentative) },
      };
    },
    finish(text: string) {
      return correct(text).trim();
    },
  };
}

const failed = (cause = "Slub Dictation is unavailable") =>
  new SpeechOperationError({ operation: "Slub Dictation live transcription", cause });

export const startSlubDictationStream = Effect.fn("CloudSpeech.startSlubDictationStream")(
  function* (token: string, options: SpeechTranscriptionOptions, base?: string) {
    const connect = yield* Socket.WebSocketConstructor;
    const socket = yield* Effect.acquireRelease(
      Effect.try({
        try: () =>
          connect(slubDictationUrl(options, "live", base).toString(), {
            headers: { Authorization: `Bearer ${token}` },
          }),
        catch: () => failed(),
      }),
      (opened) => Effect.sync(() => opened.close()),
    );
    const transcript = createSlubDictationTranscript(options);
    const opened = Promise.withResolvers<boolean>();
    const finished = Promise.withResolvers<string | null>();
    let disconnected = false;
    let finishing = false;
    let errorCode: string | undefined;
    let byteLength = 0;
    let revision = 0;
    const disconnect = () => {
      disconnected = true;
      opened.resolve(false);
      finished.resolve(null);
    };
    // Audio sent before the relay's "ready" is queued there, so an open socket is enough.
    socket.addEventListener("open", () => opened.resolve(true), { once: true });
    socket.addEventListener("error", disconnect, { once: true });
    socket.addEventListener("close", disconnect, { once: true });
    socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string") return;
      try {
        const message = JSON.parse(data) as { type?: string; error?: { code?: string } };
        if (message.type === "error") {
          errorCode = message.error?.code;
          disconnect();
          return;
        }
        const done = decodeDone(message);
        if (done._tag === "Some") {
          // A relay deadline or upstream disconnect can also send "done". Its text
          // covers only a prefix, so the client must recover this range from PCM.
          if (!finishing) return disconnect();
          finished.resolve(done.value.text);
        } else transcript.receive(message);
      } catch {
        disconnect();
      }
    });
    if (
      !(yield* Effect.promise(() => opened.promise).pipe(
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(false) }),
      ))
    )
      return yield* failed();

    return {
      feed: (bytes) =>
        Effect.try({
          try: () => {
            byteLength += bytes.byteLength;
            if (
              // The client rotates well before the relay's hard per-connection limit.
              byteLength > 10 * 60 * 16_000 * Float32Array.BYTES_PER_ELEMENT ||
              disconnected ||
              socket.readyState !== WebSocket.OPEN ||
              ("bufferedAmount" in socket &&
                typeof socket.bufferedAmount === "number" &&
                socket.bufferedAmount > 256_000)
            )
              throw failed(errorCode);
            const pcm = Int16Array.from(decodeSpeechPcm(bytes), (sample) =>
              Math.round(sample * (sample < 0 ? 32_768 : 32_767)),
            );
            socket.send(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
            const update = transcript.snapshot(revision);
            revision = update.revision;
            return update;
          },
          catch: () => failed(errorCode),
        }),
      finish: Effect.gen(function* () {
        if (!byteLength) return "";
        yield* Effect.try({
          try: () => {
            if (disconnected || socket.readyState !== WebSocket.OPEN) throw failed(errorCode);
            finishing = true;
            socket.send('{"type":"finish"}');
          },
          catch: () => failed(errorCode),
        });
        const text = yield* Effect.promise(() => finished.promise).pipe(
          Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.succeed(null) }),
        );
        if (text === null) return yield* failed(errorCode);
        return transcript.finish(text);
      }),
    } satisfies SpeechStream;
  },
  Effect.provide(NodeSocket.layerWebSocketConstructor),
);
