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
  readonly streaming?: VoiceStreamingSession & {
    readonly feed: (pcm: Float32Array) => void;
    readonly cancel?: () => void;
  };
};

const SAMPLE_RATE = 16_000;
const SEGMENT_TARGET = SAMPLE_RATE * 30;
export const SEGMENT_LIMIT = SAMPLE_RATE * 45;
const QUIET_SAMPLES = SAMPLE_RATE * 0.3;
const QUIET_ENERGY = 0.003 ** 2;
// Too short to hold a word. Groq answers HTTP 400 below 0.01 s, and a microphone that stalls as it
// opens leaves recordings of a few milliseconds; those are never uploaded.
export const MIN_UPLOAD_SAMPLES = SAMPLE_RATE / 10;

export function completedSegmentText(part: RecordingSegment, result: string) {
  const words = result.trim();
  if (!words && part.preview && part.end - part.start >= MIN_UPLOAD_SAMPLES)
    throw new Error("Transcription failed");
  return words || part.preview || "";
}

export function createSegmentedTranscription(input: {
  readonly options: VoiceTranscriptionOptions;
  readonly prepare: (
    canStream: () => boolean,
    onText: (text: SpeechStreamText) => void,
    options: VoiceTranscriptionOptions,
    onStreamError: () => void,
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
  const { signal } = input.options;
  let total = 0;
  let quiet = 0;
  let stopped = false;
  let prepared: PreparedPcmTranscription | undefined;
  let preparationError: unknown;
  let serial = Promise.resolve();
  let finishing: Promise<string> | undefined;
  const pending = new Set<Promise<void>>();
  let warned = false;
  let liveShown = false;
  let active: ReturnType<typeof openSegment> | undefined;

  const join = (parts: string[]) => parts.filter(Boolean).join(" ");
  const transcript = () => join(segments.map((part) => part.text ?? part.preview ?? ""));
  const publish = () => {
    const prefix = transcript();
    const committed = join([prefix, active?.preview?.committed.trim() ?? ""]);
    const tentative = active?.preview?.tentative.trim() ?? "";
    const text = join([committed, tentative]);
    if (id) {
      const previous = store.get(id)?.transcript;
      store.update(id, {
        segments,
        ...(!liveShown && (text || !previous) ? { transcript: text } : {}),
      });
    }
    if (!liveShown && !signal.aborted && text)
      input.onText?.({
        committed,
        tentative: committed && tentative ? " " + tentative : tentative,
      });
  };
  const endLive = () => {
    live?.cancel();
    live = null;
    liveShown = false;
  };
  let live: LiveTranscription | null =
    input.live?.({
      onText: (text) => {
        if (signal.aborted || !live) return;
        const words = join([text.committed.trim(), text.tentative.trim()]);
        if (!words) return;
        liveShown = true;
        if (id) store.update(id, { transcript: words });
        input.onText?.(text);
      },
      onFail: endLive,
    }) ?? null;
  signal.addEventListener("abort", endLive, { once: true });

  const blob = (from: number, to: number) => {
    const parts: Float32Array<ArrayBuffer>[] = [];
    let offset = 0;
    for (const chunk of chunks) {
      const left = Math.max(0, from - offset);
      const right = Math.min(chunk.length, to - offset);
      if (right > left) parts.push(chunk.subarray(left, right));
      offset += chunk.length;
      if (offset >= to) break;
    }
    return new Blob(parts, { type: "application/octet-stream" });
  };

  const save = (part: RecordingSegment, text: string, options: VoiceTranscriptionOptions) => {
    options.signal.throwIfAborted();
    part.text = completedSegmentText(part, text);
    delete part.error;
    publish();
  };
  const transcribe = async (part: RecordingSegment, options: VoiceTranscriptionOptions) => {
    options.signal.throwIfAborted();
    const uri = URL.createObjectURL(blob(part.start, part.end));
    try {
      const destination =
        options.signal !== signal || !prepared
          ? await input.prepare(
              () => false,
              () => {},
              options,
              () => {},
            )
          : prepared;
      options.signal.throwIfAborted();
      save(part, await destination.transcribe(uri, options), options);
    } catch (error) {
      options.signal.throwIfAborted();
      part.error = error instanceof Error ? error.message : String(error);
      if (id) store.update(id, { segments, lastError: part.error });
      throw error;
    } finally {
      URL.revokeObjectURL(uri);
    }
  };

  // A relay connection owns exactly one audio range. Open the next one while the
  // previous final words are in flight, so neither a slow flush nor the relay cap pauses capture.
  function openSegment(start: number) {
    const part: RecordingSegment = { start, end: start };
    const waiting: Float32Array[] = [];
    let stream: PreparedPcmTranscription["streaming"];
    let failed = false;
    let closed = false;
    let preview: SpeechStreamText | undefined;
    const onError = () => {
      failed = true;
    };
    const onText = (text: SpeechStreamText) => {
      if (closed || failed || signal.aborted) return;
      const words = join([text.committed.trim(), text.tentative.trim()]);
      if (!words) return;
      preview = text;
      part.preview = words;
      publish();
    };
    const feed = (pcm: Float32Array) => {
      if (failed || signal.aborted) return;
      if (!stream) {
        if (!prepared || prepared.streaming) waiting.push(pcm);
        return;
      }
      try {
        stream.feed(pcm);
      } catch {
        onError();
      }
    };
    const prepare = () =>
      input.prepare(() => !stopped && !signal.aborted, onText, input.options, onError);
    const destination =
      start === 0
        ? prepare()
        : first.ready.then(() =>
            prepared?.streaming && !signal.aborted && !stopped ? prepare() : undefined,
          );
    const ready: Promise<void> = destination
      .then((value) => {
        if (start === 0) prepared = value;
        stream = value?.streaming;
        if (stream) {
          endLive();
          for (const chunk of waiting) feed(chunk);
        }
      })
      .catch((error: unknown) => {
        preparationError = error;
      })
      .finally(() => {
        waiting.length = 0;
      });

    const finish = async () => {
      await ready;
      if (signal.aborted) return;
      if (stream && !failed) {
        try {
          const text = await stream.finish(input.options);
          if (!failed && (text.trim() || !part.preview)) {
            save(part, text, input.options);
            return;
          }
        } catch {
          // Only this range needs batch recovery. Later streams can still publish.
        } finally {
          closed = true;
        }
      }
      closed = true;
      stream?.cancel?.();
      if (signal.aborted) return;
      if (part.end - part.start < MIN_UPLOAD_SAMPLES) {
        save(part, "", input.options);
        return;
      }
      serial = serial.then(() => transcribe(part, input.options)).catch(() => {});
      await serial;
    };
    return {
      part,
      feed,
      finish,
      ready,
      get preview() {
        return preview;
      },
      get failed() {
        return failed;
      },
    };
  }
  const first = openSegment(0);
  active = first;

  const seal = () => {
    if (!active || active.part.start === total) return;
    const piece = active;
    piece.part.end = total;
    segments.push(piece.part);
    active = undefined;
    quiet = 0;
    if (id) store.update(id, { segments });
    const operation = piece.finish().finally(() => {
      pending.delete(operation);
      if (!pending.size) warned = false;
    });
    pending.add(operation);
    if (pending.size >= 2 && !warned) {
      warned = true;
      input.onWarning();
    }
  };

  return {
    get locale() {
      return prepared?.locale ?? "auto";
    },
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
      if (stopped) return;
      chunks.push(pcm);
      if (id) store.append(id, pcm);
      if (signal.aborted) {
        // The worklet's last partial frame is local only after cancellation.
        total += pcm.length;
        return;
      }
      try {
        live?.feed(pcm);
      } catch {
        endLive();
      }
      // Reconnect promptly after a working stream drops. During a sustained outage,
      // limit new connection attempts to the normal segment cadence.
      if (active?.failed && active.preview && total - active.part.start >= SAMPLE_RATE * 2) seal();
      let from = 0;
      for (let offset = 0; offset < pcm.length; offset += 160) {
        active ??= openSegment(total);
        const frame = pcm.subarray(offset, Math.min(offset + 160, pcm.length));
        const energy = frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length;
        total += frame.length;
        quiet = energy < QUIET_ENERGY ? quiet + frame.length : 0;
        if (
          total - active.part.start >= SEGMENT_LIMIT ||
          (total - active.part.start >= SEGMENT_TARGET && quiet >= QUIET_SAMPLES)
        ) {
          const end = offset + frame.length;
          active.feed(pcm.subarray(from, end));
          from = end;
          seal();
        }
      }
      if (from < pcm.length) active?.feed(pcm.subarray(from));
    },
    async finish(options = input.options): Promise<string> {
      if (finishing) return finishing;
      finishing = (async () => {
        stopped = true;
        live?.close();
        options.signal.throwIfAborted();
        if (id) store.update(id, { status: "transcribing" });
        seal();
        await first.ready;
        if (!total && prepared?.streaming) return prepared.streaming.finish(options);
        await Promise.all(pending);
        options.signal.throwIfAborted();
        let failure: unknown;
        for (const part of segments) {
          if (part.text !== undefined) continue;
          options.signal.throwIfAborted();
          try {
            await transcribe(part, options);
          } catch (error) {
            failure ??= error;
          }
        }
        if (failure) throw failure;
        options.signal.throwIfAborted();
        if (!total && preparationError) throw preparationError;
        const text = transcript();
        if (id) {
          store.update(id, { segments, ...(text ? { transcript: text } : {}) });
          await store.flush();
          options.signal.throwIfAborted();
        }
        return text;
      })();
      try {
        return await finishing;
      } finally {
        finishing = undefined;
        endLive();
      }
    },
  };
}
