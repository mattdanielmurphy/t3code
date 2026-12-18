import type { SpeechStreamText } from "@t3tools/contracts";
import type {
  PreparedVoiceTranscription,
  VoiceStreamingSession,
  VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import {
  voiceRecordings,
  type VoiceRecordingStore,
  type RecordingSegment,
} from "../voiceRecordingStore";
import type { LiveTranscription, StartLiveTranscription } from "../appleSpeechLive";

export type PreparedPcmTranscription = PreparedVoiceTranscription & {
  readonly streaming?: VoiceStreamingSession & { readonly feed: (pcm: Float32Array) => void };
};

const SAMPLE_RATE = 16_000;
const SEGMENT_TARGET = SAMPLE_RATE * 30;
const SEGMENT_LIMIT = SAMPLE_RATE * 45;
const QUIET_SAMPLES = SAMPLE_RATE * 0.3;
const QUIET_ENERGY = 0.003 ** 2;
// Too short to hold a word. Groq answers HTTP 400 below 0.01 s, and a microphone that stalls as it
// opens leaves recordings of a few milliseconds; those are never uploaded.
export const MIN_UPLOAD_SAMPLES = SAMPLE_RATE / 10;

export function createSegmentedTranscription(input: {
  readonly options: VoiceTranscriptionOptions;
  readonly prepare: (
    canStream: () => boolean,
    onText: (text: SpeechStreamText) => void,
    options: VoiceTranscriptionOptions,
  ) => Promise<PreparedPcmTranscription>;
  readonly recordingId?: string;
  readonly store?: VoiceRecordingStore;
  readonly onText?: ((text: SpeechStreamText) => void) | undefined;
  /** A word-by-word preview for destinations that only transcribe finished segments. */
  readonly live?: StartLiveTranscription | undefined;
  readonly onWarning: () => void;
  readonly onLimit: () => void;
  readonly onError: (error: unknown) => void;
}) {
  const store = input.store ?? voiceRecordings;
  const id = input.recordingId;
  const segments: RecordingSegment[] = [];
  const chunks: Float32Array<ArrayBuffer>[] = [];
  let total = 0;
  let start = 0;
  let quiet = 0;
  let stopped = false;
  let prepared: PreparedPcmTranscription | undefined;
  let preparationError: unknown;
  let serial = Promise.resolve();
  let finishing: Promise<string> | undefined;
  let streamFailed = false;
  let outstanding = 0;
  let warned = false;
  // Once live words arrive they own the preview; finished segments only reach the saved recording.
  let liveShown = false;
  const publish = () => {
    const transcript = segments
      .map((segment) => segment.text ?? "")
      .filter(Boolean)
      .join(" ");
    if (id) store.update(id, { segments, transcript });
    if (!liveShown) input.onText?.({ committed: transcript, tentative: "" });
  };
  const endLive = () => {
    live?.cancel();
    live = null;
    if (liveShown) {
      liveShown = false;
      publish();
    }
  };
  let live: LiveTranscription | null =
    input.live?.({
      onText: (text) => {
        liveShown = true;
        input.onText?.(text);
      },
      onFail: endLive,
    }) ?? null;
  input.options.signal.addEventListener("abort", () => live?.cancel(), { once: true });
  const ready = input
    .prepare(
      () => !stopped && !input.options.signal.aborted,
      (text) => {
        if (id)
          store.update(id, {
            transcript: [text.committed, text.tentative].filter(Boolean).join(" "),
          });
        input.onText?.(text);
      },
      input.options,
    )
    .then((value) => {
      prepared = value;
      if (value.streaming) {
        endLive();
        for (const chunk of chunks) value.streaming.feed(chunk);
      }
      return value;
    })
    .catch((error: unknown) => {
      preparationError = error;
    });

  const blob = (from: number, to: number) => {
    const parts: Float32Array<ArrayBuffer>[] = [];
    let offset = 0;
    for (const chunk of chunks) {
      const left = Math.max(0, from - offset);
      const right = Math.min(chunk.length, to - offset);
      if (right > left) parts.push(chunk.slice(left, right));
      offset += chunk.length;
      if (offset >= to) break;
    }
    return new Blob(parts, { type: "application/octet-stream" });
  };
  const transcribe = async (segment: RecordingSegment, options: VoiceTranscriptionOptions) => {
    const uri = URL.createObjectURL(blob(segment.start, segment.end));
    try {
      options.signal.throwIfAborted();
      await ready;
      // A new signal also re-prepares a failed destination; no stream is opened for a retry.
      const destination =
        options.signal !== input.options.signal || !prepared
          ? await input.prepare(
              () => false,
              () => {},
              options,
            )
          : prepared;
      const text = await destination.transcribe(uri, options);
      options.signal.throwIfAborted();
      segment.text = text.trim();
      delete segment.error;
      publish();
    } catch (error) {
      segment.error = error instanceof Error ? error.message : String(error);
      if (id) store.update(id, { segments, lastError: segment.error });
      throw error;
    } finally {
      URL.revokeObjectURL(uri);
    }
  };
  const seal = () => {
    if (total === start) return;
    const segment: RecordingSegment = { start, end: total };
    start = total;
    quiet = 0;
    segments.push(segment);
    if (segment.end - segment.start < MIN_UPLOAD_SAMPLES) {
      segment.text = "";
      publish();
      return;
    }
    if (prepared?.streaming) {
      if (id) store.update(id, { segments });
      return;
    }
    publish();
    outstanding++;
    if (outstanding >= 2 && !warned) {
      warned = true;
      input.onWarning();
    }
    serial = serial.then(async () => {
      try {
        await ready;
        if (!prepared?.streaming) await transcribe(segment, input.options);
      } catch {
      } finally {
        outstanding--;
        if (outstanding === 0) warned = false;
      }
    });
  };

  return {
    get locale() {
      return prepared?.locale ?? "auto";
    },
    // The controller calls finish for both streamed and background batch transcription.
    get streaming() {
      return true;
    },
    recordingBlob() {
      return total ? blob(0, total) : null;
    },
    transcribe(_uri: string, options: VoiceTranscriptionOptions) {
      return this.finish(options);
    },
    feed(pcm: Float32Array<ArrayBuffer>) {
      if (stopped || input.options.signal.aborted) return;
      chunks.push(pcm);
      if (id) store.append(id, pcm);
      try {
        live?.feed(pcm);
      } catch {
        endLive();
      }
      if (prepared?.streaming) {
        try {
          prepared.streaming.feed(pcm);
        } catch (error) {
          streamFailed = true;
          input.onError(error);
        }
      }
      // Analyze sample windows so the quiet period is continuous, including across chunks.
      for (let offset = 0; offset < pcm.length; offset += 160) {
        const frame = pcm.subarray(offset, Math.min(offset + 160, pcm.length));
        const energy = frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length;
        total += frame.length;
        quiet = energy < QUIET_ENERGY ? quiet + frame.length : 0;
        if (
          total - start >= SEGMENT_LIMIT ||
          (total - start >= SEGMENT_TARGET && quiet >= QUIET_SAMPLES)
        )
          seal();
      }
    },
    async finish(options = input.options): Promise<string> {
      if (finishing) return finishing;
      finishing = (async () => {
        stopped = true;
        live?.close();
        await ready;
        if (id) store.update(id, { status: "transcribing" });
        if (prepared?.streaming && !streamFailed && options.signal === input.options.signal) {
          try {
            const text = await prepared.streaming.finish(options);
            segments.length = 0;
            segments.push({ start: 0, end: total, text: text.trim() });
            start = total;
            publish();
            return text;
          } catch {
            streamFailed = true;
          }
        }
        // Failed streams use the full local copy. Batch retries keep every successful segment.
        if (prepared?.streaming && start === 0) {
          segments.push(
            total < MIN_UPLOAD_SAMPLES
              ? { start: 0, end: total, text: "" }
              : { start: 0, end: total },
          );
          start = total;
        } else seal();
        await serial;
        let failure: unknown;
        for (const segment of segments) {
          if (segment.text !== undefined) continue;
          try {
            await transcribe(segment, options);
          } catch (error) {
            failure ??= error;
          }
        }
        if (failure) throw failure;
        options.signal.throwIfAborted();
        if (!total && preparationError) throw preparationError;
        publish();
        return segments
          .map((segment) => segment.text ?? "")
          .filter(Boolean)
          .join(" ");
      })();
      try {
        return await finishing;
      } finally {
        finishing = undefined;
        // The next recording must not receive this one's late preview words.
        live?.cancel();
        live = null;
      }
    },
  };
}
