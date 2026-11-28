import type { SpeechStreamText } from "@t3tools/contracts";
import type {
  PreparedVoiceTranscription,
  VoiceStreamingSession,
  VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";

export type PreparedPcmTranscription = PreparedVoiceTranscription & {
  readonly streaming?: VoiceStreamingSession & { readonly feed: (pcm: Float32Array) => void };
};

// Stay below the server's five-minute per-request budget, including resampler tails.
const SEGMENT_SAMPLES = 16_000 * 240;
const QUIET_WINDOW_START = 16_000 * 238;
const QUIET_FRAME_SAMPLES = 320;
const QUIET_ENERGY = 0.003 ** 2;

export function createSegmentedTranscription(input: {
  readonly options: VoiceTranscriptionOptions;
  readonly prepare: (
    canStream: () => boolean,
    onText: (text: SpeechStreamText) => void,
  ) => Promise<PreparedPcmTranscription>;
  readonly onText?: ((text: SpeechStreamText) => void) | undefined;
  readonly onWarning: () => void;
  readonly onLimit: () => void;
  readonly onError: (error: unknown) => void;
}) {
  const { signal } = input.options;
  const results: Promise<string>[] = [];
  const completed: string[] = [];
  let preview: SpeechStreamText = { committed: "", tentative: "" };
  const publish = () => {
    let count = 0;
    while (completed[count] !== undefined) count++;
    const prefix = completed.slice(0, count).filter(Boolean).join(" ");
    const live = count === results.length ? preview : { committed: "", tentative: "" };
    input.onText?.({
      committed: [prefix, live.committed].filter(Boolean).join(" "),
      tentative: live.tentative,
    });
  };
  let outstanding = 0;
  let stopped = false;
  let locale = "auto";
  let reported = false;
  const report = (error: unknown) => {
    if (!signal.aborted && !reported) {
      reported = true;
      input.onError(error);
    }
  };

  const segment = () => {
    const index = results.length;
    let chunks: Float32Array<ArrayBuffer>[] = [];
    let samples = 0;
    let sealed = false;
    let destination: PreparedPcmTranscription | undefined;
    const ready = input
      .prepare(
        () => !sealed && !stopped && !signal.aborted,
        (text) => {
          if (!signal.aborted && index === results.length) {
            preview = text;
            publish();
          }
        },
      )
      .then((value) => {
        signal.throwIfAborted();
        destination = value;
        locale = value.locale;
        if (value.streaming) {
          for (const chunk of chunks) value.streaming.feed(chunk);
          chunks = [];
        }
        return value;
      });
    void ready.catch(report);
    return {
      get samples() {
        return samples;
      },
      get streaming() {
        return destination?.streaming;
      },
      blob() {
        return new Blob(chunks, { type: "application/octet-stream" });
      },
      async transcribe(uri: string, options: VoiceTranscriptionOptions) {
        const prepared = await ready;
        chunks = [];
        return prepared.transcribe(uri, options);
      },
      push(pcm: Float32Array<ArrayBuffer>) {
        samples += pcm.length;
        if (destination?.streaming) destination.streaming.feed(pcm);
        else chunks.push(pcm);
      },
      finish() {
        sealed = true;
        preview = { committed: "", tentative: "" };
        outstanding++;
        const result = ready
          .then(async (prepared) => {
            signal.throwIfAborted();
            if (prepared.streaming) return prepared.streaming.finish(input.options);
            if (!samples) return "";
            const uri = URL.createObjectURL(new Blob(chunks, { type: "application/octet-stream" }));
            chunks = [];
            try {
              return await prepared.transcribe(uri, input.options);
            } finally {
              URL.revokeObjectURL(uri);
            }
          })
          .then((text) => {
            completed[index] = text.trim();
            if (!signal.aborted) publish();
            return text;
          })
          .finally(() => {
            chunks = [];
            outstanding--;
          });
        results.push(result);
        void result.catch(report);
      },
    };
  };
  let current: ReturnType<typeof segment> | undefined = segment();
  let finished: Promise<string> | undefined;
  return {
    get locale() {
      return locale;
    },
    get streaming() {
      return results.length > 0 || Boolean(current?.streaming);
    },
    recordingBlob() {
      return results.length === 0 && current && !current.streaming && current.samples
        ? current.blob()
        : null;
    },
    transcribe(uri: string, options: VoiceTranscriptionOptions) {
      if (!current) return Promise.reject(new Error("No active transcription segment."));
      return current.transcribe(uri, options);
    },
    feed(pcm: Float32Array<ArrayBuffer>) {
      if (stopped || signal.aborted) return;
      let offset = 0;
      while (offset < pcm.length) {
        current ??= segment();
        const length = Math.min(
          pcm.length - offset,
          SEGMENT_SAMPLES - current.samples,
          current.samples >= QUIET_WINDOW_START
            ? QUIET_FRAME_SAMPLES
            : QUIET_WINDOW_START - current.samples,
        );
        const frame = pcm.slice(offset, offset + length);
        current.push(frame);
        offset += length;
        const quiet =
          current.samples >= QUIET_WINDOW_START &&
          frame.length >= QUIET_FRAME_SAMPLES &&
          frame.reduce((energy, sample) => energy + sample * sample, 0) / frame.length <
            QUIET_ENERGY;
        if (current.samples === SEGMENT_SAMPLES || quiet) {
          current.finish();
          current = undefined;
          // Bound retained PCM when the destination cannot keep up with capture.
          if (outstanding === 2) input.onWarning();
          if (outstanding >= 3) {
            input.onLimit();
          }
        }
      }
    },
    finish() {
      if (!finished) {
        stopped = true;
        current?.finish();
        finished = Promise.all(results).then((texts) => {
          signal.throwIfAborted();
          return texts
            .map((text) => text.trim())
            .filter(Boolean)
            .join(" ");
        });
      }
      return finished;
    },
  };
}
