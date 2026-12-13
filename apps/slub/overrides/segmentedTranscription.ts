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
import { DictationEvidence, dictationSnapshot } from "../dictationFormatContract";
import { voiceDeadline } from "../mobile/threadVoice/voiceDeadline";

export type PreparedPcmTranscription = PreparedVoiceTranscription & {
  readonly streaming?: VoiceStreamingSession & {
    readonly feed: (pcm: Float32Array) => void;
    cancel?(): void;
  };
  readonly preview?: { feed(pcm: Float32Array): void; cancel(): void };
};

const SAMPLE_RATE = 16_000;
const SEGMENT_TARGET = SAMPLE_RATE * 30;
const SEGMENT_LIMIT = SAMPLE_RATE * 45;
const QUIET_SAMPLES = SAMPLE_RATE * 0.3;
const QUIET_ENERGY = 0.003 ** 2;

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
  readonly onWarning: () => void;
  readonly onLimit: () => void;
  readonly onError: (error: unknown) => void;
}) {
  const store = input.store ?? voiceRecordings;
  const id = input.recordingId;
  const segments: RecordingSegment[] = [];
  const chunks: Float32Array<ArrayBuffer>[] = [];
  const evidence = new Map<RecordingSegment, DictationEvidence>();
  let current = new DictationEvidence();
  let live = "";
  let liveAt = 0;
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
  const publish = () => {
    const transcript = segments
      .map((segment) => segment.text ?? "")
      .filter(Boolean)
      .join(" ");
    const showingPreview = !stopped && live && total - liveAt < SAMPLE_RATE * 4;
    if (id) store.update(id, { segments, transcript: showingPreview ? live : transcript });
    if (!showingPreview) input.onText?.({ committed: transcript, tentative: "" });
  };
  const ready = input
    .prepare(
      () => !stopped && !input.options.signal.aborted,
      (text) => {
        if (stopped || input.options.signal.aborted) return;
        const next = dictationSnapshot(text.committed, text.tentative);
        if (next === live) return;
        live = next;
        liveAt = total;
        if (prepared?.preview) current.heard(next);
        if (id) store.update(id, { transcript: live });
        input.onText?.({
          // The web composer renders adjacent spans, so retain their separator.
          committed: text.committed.trim(),
          tentative: live.slice(text.committed.trim().length),
        });
      },
      input.options,
    )
    .then((value) => {
      prepared = value;
      const pipe = value.streaming ?? value.preview;
      if (pipe) for (const chunk of chunks) pipe.feed(chunk);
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
      const proof = evidence.get(segment);
      segment.text = proof ? proof.clean(text) : text.trim();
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
    evidence.set(segment, current);
    current = new DictationEvidence();
    start = total;
    quiet = 0;
    segments.push(segment);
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
      const pipe = prepared?.streaming ?? prepared?.preview;
      if (pipe && !streamFailed) {
        try {
          pipe.feed(pcm);
        } catch {
          streamFailed = true;
          pipe.cancel?.();
        }
      }
      // Analyze sample windows so the quiet period is continuous, including across chunks.
      for (let offset = 0; offset < pcm.length; offset += 160) {
        const frame = pcm.subarray(offset, Math.min(offset + 160, pcm.length));
        const energy = current.feed(frame);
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
        await ready;
        prepared?.preview?.cancel();
        if (id) store.update(id, { status: "transcribing" });
        if (prepared?.streaming && !streamFailed && options.signal === input.options.signal) {
          try {
            const stream = prepared.streaming;
            const text = await voiceDeadline(options.signal, 12000, (signal) =>
              stream.finish({ signal }),
            );
            if (!text.trim() && total) throw new Error("Empty stream");
            const final = segments.length ? text : current.clean(text);
            segments.length = 0;
            segments.push({ start: 0, end: total, text: final.trim() });
            start = total;
            publish();
            return final;
          } catch {
            prepared.streaming.cancel?.();
            options.signal.throwIfAborted();
            streamFailed = true;
          }
        }
        // Failed streams use the full local copy. Batch retries keep every successful segment.
        seal();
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
      }
    },
  };
}
