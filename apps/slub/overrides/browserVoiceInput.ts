import { cloudSpeechLanguages, effectiveSpeechLanguage } from "@t3tools/shared/speech";
import {
  getCloudSpeechKeys,
  requireCloudSpeechKey,
  transcribeCloudPcm,
  getEnvironmentSpeechStatus,
  getEnvironmentSpeechStreamUrl,
  openSpeechStream,
  throwIfVoiceTranscriptionAborted,
  transcribeEnvironmentPcm,
  type VoiceInputErrorCode,
  VoiceTranscriptionError,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type {
  SpeechTranscriptionOptions,
  SpeechStreamText,
  EnvironmentSpeechStatus,
} from "@t3tools/contracts";
import type { CloudSpeechModelId, CloudSpeechProvider } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "../../web/src/speech/appleSpeech";
import { createBrowserPcmCapture } from "./browserPcmCapture";
import { runEnvironmentSpeech } from "../../web/src/speech/runEnvironmentSpeech";
import { msg } from "gt-react";
import { m } from "../../web/src/i18n/messages";
import { toastManager } from "../../web/src/components/ui/toast";
import { OPENROUTER_WHISPER } from "../firstRun";
import { withGroqFallback } from "../groqFallback";

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

export function createBrowserVoiceInputPlatform(input: {
  readonly prepared: PreparedConnection;
  readonly cloudProvider?: CloudSpeechProvider | undefined;
  /** The exact OpenRouter model the grant names; required with that provider. */
  readonly cloudModel?: CloudSpeechModelId | undefined;
  readonly hasAudioConsent: () => boolean;
  readonly getTranscriptionOptions: () => SpeechTranscriptionOptions;
  readonly getStatusListener?: () => ((status: EnvironmentSpeechStatus) => void) | undefined;
  readonly getStreamingEnabled: () => boolean;
  readonly getMicrophoneId: () => string | Promise<string>;
  readonly onLevel: (level: number) => void;
  readonly onDurationLimit: () => void;
  readonly onDurationWarning?: () => void;
  readonly onText: (text: SpeechStreamText) => void;
  readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
}) {
  // Groq's quota is shared by every chunk of a recording, so tell the user once per recording.
  let notifiedFor: AbortSignal | undefined;
  let recording:
    | {
        readonly signal: AbortSignal;
        readonly options: SpeechTranscriptionOptions;
        readonly streaming: boolean;
      }
    | undefined;
  return createBrowserPcmCapture(input, async (options, canStream, onText) => {
    const onStatus = input.getStatusListener?.();
    if (recording?.signal !== options.signal) {
      recording = {
        signal: options.signal,
        options: input.getTranscriptionOptions(),
        streaming: input.getStreamingEnabled(),
      };
    }
    const recordingOptions = recording.options;
    const streamingEnabled = recording.streaming;
    const transcribeRecording = async (
      uri: string,
      { signal: transcriptionSignal }: VoiceTranscriptionOptions,
    ) => {
      try {
        const response = await fetch(uri, { signal: transcriptionSignal });
        const pcm = new Uint8Array(await response.arrayBuffer());
        const send = (provider: CloudSpeechProvider | undefined, model?: CloudSpeechModelId) =>
          runEnvironmentSpeech(
            provider
              ? transcribeCloudPcm(
                  input.prepared,
                  provider,
                  pcm,
                  recordingOptions,
                  input.hasAudioConsent,
                  model,
                )
              : transcribeEnvironmentPcm(
                  input.prepared,
                  pcm,
                  recordingOptions,
                  input.hasAudioConsent,
                ),
            { signal: transcriptionSignal },
          );
        const result = await withGroqFallback({
          provider: input.cloudProvider,
          primary: () => send(input.cloudProvider, input.cloudModel),
          openRouterSaved: () =>
            runEnvironmentSpeech(getCloudSpeechKeys(input.prepared), {
              signal: transcriptionSignal,
            }).then(
              (keys) => keys.openrouter === true,
              () => false,
            ),
          fallback: () => send("openrouter", OPENROUTER_WHISPER),
          onFallback: () => {
            if (notifiedFor === options.signal) return;
            notifiedFor = options.signal;
            toastManager.add({
              type: "warning",
              title: m(msg("Groq hit its usage limit")),
              description: m(msg("This recording was sent to OpenRouter Whisper instead.")),
            });
          },
        });
        throwIfVoiceTranscriptionAborted(transcriptionSignal);
        return result.text;
      } catch (cause) {
        throwIfVoiceTranscriptionAborted(transcriptionSignal);
        if (isVoiceTranscriptionError(cause)) throw cause;
        throw new VoiceTranscriptionError({
          code: "transcription-failed",
          message: m(msg("Voice transcription failed. Check the destination in Settings → Voice.")),
          cause,
        });
      }
    };
    if (input.cloudProvider) {
      if (input.cloudProvider === "openrouter" && !input.cloudModel)
        throw new VoiceTranscriptionError({
          code: "unavailable",
          message: m(msg("Choose an OpenRouter model in Settings → Voice.")),
        });
      await runEnvironmentSpeech(
        requireCloudSpeechKey(input.prepared, input.cloudProvider),
        options,
      );
      throwIfVoiceTranscriptionAborted(options.signal);
      return {
        locale: effectiveSpeechLanguage(cloudSpeechLanguages, recordingOptions.speechLanguage),
        transcribe: transcribeRecording,
      };
    }
    const status = await runEnvironmentSpeech(getEnvironmentSpeechStatus(input.prepared), options);
    throwIfVoiceTranscriptionAborted(options.signal);
    onStatus?.(status);
    throwIfVoiceTranscriptionAborted(options.signal);
    if (!status.supported)
      throw new VoiceTranscriptionError({ code: "unavailable", message: status.reason });
    if (status.state === "missing-model")
      throw new VoiceTranscriptionError({
        code: "unavailable",
        message: m(msg("Could not start voice input")),
      });
    const language = status.languages
      ? effectiveSpeechLanguage(
          {
            languages: status.languages,
            supportsLanguageDetection: status.supportsLanguageDetection ?? false,
          },
          recordingOptions.speechLanguage,
        )
      : "auto";
    const nativeStreaming = status.supportsStreaming && streamingEnabled;
    const batchLocale =
      status.supportsTranslation && recordingOptions.speechTranslateToEnglish ? "en" : language;
    const batch = { locale: batchLocale, transcribe: transcribeRecording };
    if (
      !canStream() ||
      (status.supportsStreaming ? !nativeStreaming : !status.supportsBufferedStreaming)
    ) {
      return batch;
    }
    const url = await runEnvironmentSpeech(getEnvironmentSpeechStreamUrl(input.prepared), options);
    if (!canStream()) return batch;
    return {
      locale: nativeStreaming ? language : batchLocale,
      transcribe: transcribeRecording,
      streaming: openSpeechStream({
        url,
        canSend: input.hasAudioConsent,
        options: recordingOptions,
        signal: options.signal,
        onText,
        onError: (error) => input.onError(error.message),
      }),
    };
  });
}

async function waitForAppleSpeech<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  const aborted = Promise.withResolvers<never>();
  const onAbort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    return await Promise.race([request, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Records like the environment path, then transcribes in the desktop main process; audio stays on this Mac. */
export function createAppleSpeechVoiceInputPlatform(input: {
  readonly hasAudioConsent: () => boolean;
  readonly getTranscriptionOptions: () => SpeechTranscriptionOptions;
  readonly getMicrophoneId: () => string | Promise<string>;
  readonly onLevel: (level: number) => void;
  readonly onDurationLimit: () => void;
  readonly onDurationWarning?: () => void;
  readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
}) {
  return createBrowserPcmCapture(input, async ({ signal }) => {
    const appleSpeech = window.desktopBridge?.appleSpeech;
    const { speechLanguage } = input.getTranscriptionOptions();
    // The packaged app pins `navigator.language` to en-US, so "auto" asks the OS.
    const system = window.desktopBridge?.getPreferredSystemLanguages?.() ?? [];
    if (!appleSpeech) throw new Error("Apple Speech is not available.");
    signal.throwIfAborted();
    const prepared = await waitForAppleSpeech(
      appleSpeech.prepare(
        resolveAppleSpeechLocale(readAppleSpeechLocales(), speechLanguage, system) ??
          navigator.language,
      ),
      signal,
    );
    throwIfVoiceTranscriptionAborted(signal);
    if (!prepared.ok) {
      if (prepared.code === "failed") throw new Error("Apple Speech could not prepare.");
      throw new VoiceTranscriptionError({
        code: prepared.code,
        message:
          prepared.code === "unsupported-locale"
            ? m(msg("Apple Speech does not support this language."))
            : m(msg("Apple Speech is not available on this Mac.")),
      });
    }
    const locale = prepared.value;
    return {
      locale,
      transcribe: async (uri, { signal: transcriptionSignal }) => {
        const response = await fetch(uri, { signal: transcriptionSignal });
        const pcm = new Uint8Array(await response.arrayBuffer());
        throwIfVoiceTranscriptionAborted(transcriptionSignal);
        if (!input.hasAudioConsent())
          throw new VoiceTranscriptionError({
            code: "cancelled",
            message: m(msg("Voice transcription was cancelled.")),
          });
        const result = await waitForAppleSpeech(
          appleSpeech.transcribe({ locale, pcm }),
          transcriptionSignal,
        );
        throwIfVoiceTranscriptionAborted(transcriptionSignal);
        if (!result.ok) throw new Error("Apple Speech could not transcribe.");
        return result.value;
      },
    };
  });
}
