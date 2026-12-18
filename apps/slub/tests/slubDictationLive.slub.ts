// @effect-diagnostics nodeBuiltinImport:off -- Opt-in live check; runs outside an Effect runtime.
// Real speech from macOS `say` through Slub Code's own server code to the deployed Slub Dictation relay.
// Runs only with a token: SLUB_DICTATION_TOKEN="$(python3 ~/projects/ai-os/scripts/aios_secret.py stdin
// slub-dictation-token-slub-code)" bun run test -- tests/slubDictationLive.slub.ts
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, it } from "vite-plus/test";
import * as SecretResolver from "../../../packages/secret-provider-core/src/server/SecretResolver.ts";
import * as CloudSpeech from "../../server/src/speech/CloudSpeech.ts";
import * as ServerSettingsModule from "../../server/src/serverSettings.ts";
import { startSlubDictationStream } from "../slubDictationServer.ts";

const token = process.env.SLUB_DICTATION_TOKEN?.trim();
const live = token ? it : it.skip;
const phrase = "Um, tell Christie the Slub demo is ready.";
const options = {
  ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  speechLanguage: "en",
  speechRemoveFillerWords: true,
  speechCustomWords: [
    { term: "Slub", aliases: [] },
    { term: "Kristy", aliases: ["Christie"] },
  ],
};

/** 16 kHz mono float samples of `phrase`, as the browser capture sends them. */
function spoken(): Float32Array {
  const dir = NodePath.join(import.meta.dirname, "../tmp");
  NodeFS.mkdirSync(dir, { recursive: true });
  const file = NodePath.join(dir, "slub-dictation-live.wav");
  NodeChildProcess.execFileSync("say", ["-o", file, "--data-format=LEF32@16000", phrase]);
  const bytes = NodeFS.readFileSync(file);
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString("ascii", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === "data") {
      const data = bytes.subarray(at + 8, at + 8 + size);
      return new Float32Array(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      );
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("no data chunk");
}

// Whisper (the relay's batch engine) sometimes hears "Slub" as "slob"; the alias and filler steps are what's checked.
const heardRight = (text: string) =>
  /kristy/i.test(text) && /sl[ou]b/i.test(text) && /ready/i.test(text) && !/\bum\b/i.test(text);

live(
  "live: streams interim words and final text from the relay",
  async () => {
    const samples = spoken();
    const updates: string[] = [];
    const final = await Effect.runPromise(
      Effect.gen(function* () {
        const stream = yield* startSlubDictationStream(token!, options);
        // ~100 ms chunks in real time, like a microphone.
        for (let at = 0; at < samples.length; at += 1_600) {
          const chunk = samples.slice(at, at + 1_600);
          const update = yield* stream.feed(new Uint8Array(chunk.buffer));
          if (update.text) updates.push(`${update.text.committed}|${update.text.tentative}`);
          yield* Effect.sleep("100 millis");
        }
        return yield* stream.finish;
      }).pipe(Effect.scoped),
    );
    console.log(`live updates: ${updates.length}, final: ${final}`);
    expect(updates.length).toBeGreaterThan(0);
    expect(heardRight(final)).toBe(true);
  },
  60_000,
);

live(
  "live: a recording goes through CloudSpeech to the relay's batch route",
  async () => {
    const samples = spoken();
    const text = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* CloudSpeech.CloudSpeech;
        yield* service.setKey("slub" as "openai", Redacted.make(token!));
        return yield* service.transcribe(
          "slub" as "openai",
          new Uint8Array(samples.buffer),
          options,
        );
      }).pipe(
        Effect.provide(
          CloudSpeech.layer.pipe(
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(ServerSettingsModule.ServerSettingsService.layerTest()),
            Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
          ),
        ),
      ),
    );
    console.log(`batch: ${text}`);
    expect(heardRight(text)).toBe(true);
  },
  60_000,
);
