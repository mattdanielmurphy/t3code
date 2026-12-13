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

const url = "https://api.deepgram.com/v1/listen";
const Alternative = Schema.Struct({ transcript: Schema.String });
export const DeepgramRecordingResult = Schema.Struct({
  results: Schema.Struct({
    channels: Schema.Array(Schema.Struct({ alternatives: Schema.Array(Alternative) })),
  }),
});
const StreamResult = Schema.Struct({
  type: Schema.Literal("Results"),
  is_final: Schema.Boolean,
  start: Schema.optional(Schema.Number),
  duration: Schema.optional(Schema.Number),
  channel: Schema.Struct({ alternatives: Schema.Array(Alternative) }),
});
const decodeUpdate = Schema.decodeUnknownOption(StreamResult);

export function deepgramUrl(options: SpeechTranscriptionOptions, streaming: boolean) {
  const destination = new URL(url);
  const language = effectiveSpeechLanguage(cloudSpeechLanguages, options.speechLanguage);
  destination.search = new URLSearchParams({
    model: "nova-3",
    language: language === "auto" ? "multi" : language,
    smart_format: "true",
    punctuate: "true",
  }).toString();
  if (streaming) {
    destination.protocol = "wss:";
    destination.searchParams.set("encoding", "linear16");
    destination.searchParams.set("sample_rate", "16000");
    destination.searchParams.set("channels", "1");
    destination.searchParams.set("interim_results", "true");
    destination.searchParams.set("endpointing", "300");
  }
  for (const term of speechRecognitionWords(
    options.speechHints,
    options.speechCustomWords.map(({ term }) => term),
  ).slice(0, 100)) {
    destination.searchParams.append("keyterm", term);
  }
  return destination;
}

export function createDeepgramTranscript(options: SpeechTranscriptionOptions) {
  let committed = "";
  let tentative = "";
  let revision = 0;
  let through = -1;
  const correct = (text: string) => {
    const aliases = applySpeechAliases(text, options.speechCustomWords);
    return options.speechRemoveFillerWords
      ? removeSpeechFillerWords(aliases, options.speechLanguage, options.speechCorrectionWord)
      : aliases;
  };
  return {
    receive(data: unknown) {
      const update = decodeUpdate(data);
      if (update._tag === "None") return;
      const { channel, is_final, start, duration } = update.value;
      const end = start !== undefined && duration !== undefined ? start + duration : undefined;
      // A delayed interim or retransmitted final cannot reopen a completed interval.
      // Identical words spoken in a later interval remain legitimate.
      if (end !== undefined && end <= through) return;
      const text = channel.alternatives[0]?.transcript.trim() ?? "";
      if (is_final) {
        if (end !== undefined) through = end;
        if (!text && !tentative) return;
        if (text) committed = [committed, text].filter(Boolean).join(" ");
        tentative = "";
      } else {
        if (text === tentative) return;
        tentative = text;
      }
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
    finish() {
      return correct([committed, tentative].filter(Boolean).join(" ")).trim();
    },
  };
}

const failed = () =>
  new SpeechOperationError({
    operation: "Deepgram live transcription",
    cause: "The stream was unavailable",
  });

export const startDeepgramStream = Effect.fn("CloudSpeech.startDeepgramStream")(function* (
  key: string,
  options: SpeechTranscriptionOptions,
) {
  const connect = yield* Socket.WebSocketConstructor;
  const socket = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        connect(deepgramUrl(options, true).toString(), {
          headers: { Authorization: `Token ${key}` },
        }),
      catch: failed,
    }),
    (opened) => Effect.sync(() => opened.close()),
  );
  const transcript = createDeepgramTranscript(options);
  const opened = Promise.withResolvers<boolean>();
  const finished = Promise.withResolvers<boolean>();
  let finishing = false;
  let disconnected = false;
  let byteLength = 0;
  let revision = 0;
  const disconnect = () => {
    disconnected = true;
    opened.resolve(false);
    finished.resolve(false);
  };
  socket.addEventListener("open", () => opened.resolve(true), { once: true });
  socket.addEventListener("error", disconnect, { once: true });
  socket.addEventListener("close", disconnect, { once: true });
  socket.addEventListener("message", ({ data }) => {
    if (typeof data !== "string") return;
    try {
      const message = JSON.parse(data) as { type?: string };
      if (message.type === "Metadata" && finishing) finished.resolve(true);
      else if (message.type === "Error") disconnect();
      else transcript.receive(message);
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
            byteLength > 5 * 60 * 16_000 * Float32Array.BYTES_PER_ELEMENT ||
            disconnected ||
            socket.readyState !== WebSocket.OPEN ||
            ("bufferedAmount" in socket &&
              typeof socket.bufferedAmount === "number" &&
              socket.bufferedAmount > 256_000)
          )
            throw failed();
          const pcm = Int16Array.from(decodeSpeechPcm(bytes), (sample) =>
            Math.round(sample * (sample < 0 ? 32_768 : 32_767)),
          );
          socket.send(new Uint8Array(pcm.buffer));
          const update = transcript.snapshot(revision);
          revision = update.revision;
          return update;
        },
        catch: failed,
      }),
    finish: Effect.gen(function* () {
      if (!byteLength) return "";
      yield* Effect.try({
        try: () => {
          finishing = true;
          if (socket.readyState !== WebSocket.OPEN) throw failed();
          socket.send('{"type":"CloseStream"}');
        },
        catch: failed,
      });
      const complete = yield* Effect.promise(() => finished.promise).pipe(
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(false) }),
      );
      if (!complete) return yield* failed();
      return transcript.finish();
    }),
  } satisfies SpeechStream;
}, Effect.provide(NodeSocket.layerWebSocketConstructor));
