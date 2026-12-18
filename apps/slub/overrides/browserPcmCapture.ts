import {
  VoiceTranscriptionError,
  type PreparedVoiceTranscription,
  type VoiceRecorder,
  type VoiceInputErrorCode,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import type { SpeechStreamText } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  createSegmentedTranscription,
  type PreparedPcmTranscription,
} from "./segmentedTranscription";
import { requestMicrophone } from "../../web/src/speech/requestMicrophone";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { voiceRecordings, type VoiceRecording } from "../voiceRecordingStore";
import type { StartLiveTranscription } from "../appleSpeechLive";
import { createMicrophoneWatchdog, type MicrophoneWatchdog } from "../microphoneWatchdog";
import { msg } from "gt-react";
import { m } from "../../web/src/i18n/messages";

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

export function createBrowserPcmCapture(
  input: {
    readonly getRecordingContext?: () => Pick<VoiceRecording, "ownerKey" | "label" | "destination">;
    readonly getMicrophoneId: () => string | Promise<string>;
    readonly onLevel: (level: number) => void;
    readonly onDurationLimit: () => void;
    readonly onDurationWarning?: () => void;
    readonly onText?: ((text: SpeechStreamText) => void) | undefined;
    readonly live?: StartLiveTranscription | undefined;
    readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
  },
  prepare: (
    options: VoiceTranscriptionOptions,
    canStream: () => boolean,
    onText: (text: SpeechStreamText) => void,
  ) => Promise<PreparedPcmTranscription>,
) {
  let recordingId: string | undefined;
  let stopping: Promise<void> | undefined;
  let stream: MediaStream | undefined;
  let recordingUri: string | null = null;
  let audioContext: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;
  let signal: AbortSignal | undefined;
  let stopAcceptingAudio: (() => void) | undefined;
  let feed: ((pcm: Float32Array<ArrayBuffer>) => void) | undefined;
  let stopped:
    | { readonly resolve: () => void; readonly reject: (error: Error) => void }
    | undefined;
  let microphoneId = "";
  let watchdog: MicrophoneWatchdog | undefined;
  let watchdogTimer: ReturnType<typeof setInterval> | undefined;

  const stopWatchdog = () => {
    watchdog?.stop();
    watchdog = undefined;
    clearInterval(watchdogTimer);
    watchdogTimer = undefined;
  };
  // Drops the microphone, audio context and worklet without ending the recording.
  const closeGraph = () => {
    if (worklet) worklet.port.onmessage = null;
    worklet?.disconnect();
    worklet?.port.close();
    worklet = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void audioContext?.close();
    audioContext = undefined;
  };
  const openGraph = async (captureSignal: AbortSignal) => {
    const captured = await new Promise<MediaStream>((resolve, reject) => {
      const onAbort = () => reject(captureSignal.reason);
      const permission = requestMicrophone(microphoneId, captureSignal);
      captureSignal.addEventListener("abort", onAbort, { once: true });
      void permission.then(
        (media) => {
          captureSignal.removeEventListener("abort", onAbort);
          if (captureSignal.aborted) media.getTracks().forEach((track) => track.stop());
          else resolve(media);
        },
        (error: unknown) => {
          captureSignal.removeEventListener("abort", onAbort);
          reject(error);
        },
      );
    });
    if (captureSignal.aborted) {
      captured.getTracks().forEach((track) => track.stop());
      captureSignal.throwIfAborted();
    }
    stream = captured;
    const context = new AudioContext();
    audioContext = context;
    await context.audioWorklet.addModule(workletUrl);
    captureSignal.throwIfAborted();
    const node = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1 });
    worklet = node;
    node.port.onmessage = ({
      data,
    }: MessageEvent<Float32Array<ArrayBuffer> | number | "stopped">) => {
      if (data === "stopped") {
        stopped?.resolve();
        return;
      }
      if (captureSignal.aborted) return;
      watchdog?.heard();
      if (typeof data === "number") {
        input.onLevel(data);
        return;
      }
      if (feed) feed(data);
    };
    node.onprocessorerror = () => {
      stopped?.reject(new Error(m(msg("Microphone processing failed."))));
      input.onError(m(msg("Microphone processing failed.")), "microphone-failed");
    };
    for (const track of captured.getTracks())
      track.addEventListener(
        "ended",
        () => {
          // A reopened graph replaced this track; only the current one counts.
          if (stream !== captured) return;
          if (watchdog) watchdog.lost();
          else input.onError(m(msg("The microphone disconnected.")), "microphone-disconnected");
        },
        { once: true },
      );
    context.createMediaStreamSource(captured).connect(node);
    // The processor emits silence, keeping the graph active without microphone playback.
    node.connect(context.destination);
    await context.resume();
    captureSignal.throwIfAborted();
  };
  const startWatchdog = (captureSignal: AbortSignal) => {
    stopWatchdog();
    const current = createMicrophoneWatchdog({
      reopen: async () => {
        captureSignal.throwIfAborted();
        closeGraph();
        try {
          await openGraph(captureSignal);
        } catch (error) {
          closeGraph();
          throw error;
        }
        // Stopped while the microphone reopened: the recording already ended without this graph.
        if (watchdog !== current || stopping) {
          closeGraph();
          return;
        }
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
        worklet?.port.postMessage("start");
      },
      fail: () => {
        if (watchdog !== current) return;
        stopWatchdog();
        input.onError(
          m(
            msg(
              "The microphone stopped sending audio. Bluetooth headphones can do this as they switch to their microphone; try again, or pick another microphone in Settings → Voice.",
            ),
          ),
          "microphone-disconnected",
        );
      },
    });
    watchdog = current;
    watchdogTimer = setInterval(() => current.check(), 500);
  };

  const cleanupCapture = () => {
    stopWatchdog();
    worklet?.disconnect();
    worklet?.port.close();
    worklet = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void audioContext?.close();
    audioContext = undefined;
    stopped?.resolve();
    stopped = undefined;
    stopAcceptingAudio?.();
    stopAcceptingAudio = undefined;
    feed = undefined;
    input.onLevel(0);
  };

  const recorder: VoiceRecorder & { readonly hasAudio: boolean } = {
    get uri() {
      return recordingUri;
    },
    get hasAudio() {
      return recordingId !== undefined && (voiceRecordings.get(recordingId)?.samples ?? 0) > 0;
    },
    prepareToRecordAsync: async () => {
      const captureSignal = signal;
      if (!captureSignal) throw new Error(m(msg("Voice transcription is not prepared.")));
      captureSignal.throwIfAborted();
      recordingUri = recordingId ? `voice-recording:${recordingId}` : null;
      microphoneId = await input.getMicrophoneId();
      captureSignal.throwIfAborted();
      try {
        await openGraph(captureSignal);
      } catch (error) {
        cleanupCapture();
        throw error;
      }
    },
    record: () => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet?.port.postMessage("start");
      if (signal && worklet) startWatchdog(signal);
    },
    stop: () => {
      stopping ??= (async () => {
        stopWatchdog();
        if (!worklet) return;
        const pending = new Promise<void>((resolve, reject) => {
          stopped = { resolve, reject };
        });
        const timeout = setTimeout(
          () => stopped?.reject(new Error(m(msg("Microphone capture did not stop.")))),
          5_000,
        );
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
        worklet.port.postMessage("stop");
        try {
          await pending;
        } finally {
          clearTimeout(timeout);
          cleanupCapture();
          await voiceRecordings.flush();
        }
      })();
      return stopping;
    },
  };

  return {
    recorder,
    cancelRecording: () => {
      cleanupCapture();
    },
    get recordingId() {
      return recordingId;
    },
    updateRecording: (patch: Partial<Pick<VoiceRecording, "status" | "lastError">>) => {
      if (!recordingId) return;
      const current = voiceRecordings.get(recordingId);
      // A start that fails before preparing a new recording must not relabel the previous one.
      if (
        (patch.status === "interrupted" || patch.status === "failed") &&
        current?.status !== "recording" &&
        current?.status !== "transcribing"
      )
        return;
      voiceRecordings.update(recordingId, patch);
      if (patch.status === "done" || patch.status === "failed" || patch.status === "interrupted") {
        voiceRecordings.release(recordingId);
        if (current?.samples === 0) voiceRecordings.delete(recordingId);
      }
    },
    deleteRecording: (uri: string) => {
      if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
      if (recordingUri === uri) recordingUri = null;
    },
    transcriber: {
      prepare: async (options: VoiceTranscriptionOptions): Promise<PreparedVoiceTranscription> => {
        signal = options.signal;
        stopping = undefined;
        recordingId = voiceRecordings.create(
          input.getRecordingContext?.() ?? {
            ownerKey: null,
            label: null,
            destination: "Voice input",
          },
        );
        let acceptingAudio = true;
        stopAcceptingAudio = () => {
          acceptingAudio = false;
        };
        const prepared = createSegmentedTranscription({
          options,
          recordingId,
          prepare: (canStream, onText, segmentOptions) =>
            prepare(segmentOptions, () => acceptingAudio && canStream(), onText).catch(
              (cause: unknown) => {
                throw new VoiceTranscriptionError({
                  code: "preparation-failed",
                  message: isVoiceTranscriptionError(cause)
                    ? cause.message
                    : m(msg("Could not prepare voice transcription.")),
                  cause,
                });
              },
            ),
          onText: input.onText,
          live: input.live,
          onWarning: () => input.onDurationWarning?.(),
          onLimit: input.onDurationLimit,
          onError: (cause) => {
            if (!options.signal.aborted && acceptingAudio)
              input.onError(
                isVoiceTranscriptionError(cause)
                  ? cause.message
                  : m(
                      msg("Voice transcription failed. Check the destination in Settings → Voice."),
                    ),
                "transcription-failed",
              );
          },
        });
        feed = prepared.feed;
        return {
          get locale() {
            return prepared.locale;
          },
          get streaming() {
            return prepared.streaming ? { finish: () => prepared.finish() } : undefined;
          },
          transcribe: (uri, options) => prepared.transcribe(uri, options),
        };
      },
    },
  };
}
