import { cloudSpeechLanguages, effectiveSpeechLanguage } from "@t3tools/shared/speech";
import {
  getCloudSpeechKeys,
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
import type { PreparedPcmTranscription } from "./segmentedTranscription";
import { voiceDeadline } from "../mobile/threadVoice/voiceDeadline";
import { runEnvironmentSpeech } from "../../web/src/speech/runEnvironmentSpeech";
import { msg } from "gt-react";
import { m } from "../../web/src/i18n/messages";
import { toastManager } from "../../web/src/components/ui/toast";
import { OPENROUTER_WHISPER } from "../firstRun";
import { withSpeechFallback } from "../groqFallback";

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
  readonly getRecordingContext?: () => {
    ownerKey: string | null;
    label: string | null;
    destination: string;
  };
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
        /** The fallback that worked after the primary failed; later segments go straight to it. */
        fallback?: string;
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
    const current = recording;
    const recordingOptions = recording.options;
    const streamingEnabled = recording.streaming;
    const transcribeRecording = async (
      uri: string,
      { signal: transcriptionSignal }: VoiceTranscriptionOptions,
    ) => {
      try {
        const response = await fetch(uri, { signal: transcriptionSignal });
        const pcm = new Uint8Array(await response.arrayBuffer());
        const text = await transcribeSavedAudio({
          pcm,
          prepared: input.prepared,
          provider: input.cloudProvider,
          model: input.cloudModel,
          recordingOptions,
          signal: transcriptionSignal,
          hasAudioConsent: input.hasAudioConsent,
          preferred: current.fallback,
          onFallbackWorked: (provider) => {
            current.fallback = provider;
          },
          onFallback: (destination, error) => {
            if (notifiedFor === options.signal) return;
            notifiedFor = options.signal;
            showSpeechFallback(destination, error);
          },
        });
        throwIfVoiceTranscriptionAborted(transcriptionSignal);
        return text;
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
    try {
      if (input.cloudProvider) {
        if (input.cloudProvider === "openrouter" && !input.cloudModel)
          throw new VoiceTranscriptionError({
            code: "unavailable",
            message: m(msg("Choose an OpenRouter model in Settings → Voice.")),
          });
        throwIfVoiceTranscriptionAborted(options.signal);
        const batch = {
          locale: effectiveSpeechLanguage(cloudSpeechLanguages, recordingOptions.speechLanguage),
          transcribe: transcribeRecording,
        };
        if (!canStream() || !streamingEnabled) return batch;
        if (String(input.cloudProvider) !== "deepgram") {
          // Batch providers have no interim API. The same authorized computer can
          // preview locally without sending audio to a second cloud service.
          const ticket = await voiceDeadline(options.signal, 4000, async (signal) => {
            const status = await runEnvironmentSpeech(getEnvironmentSpeechStatus(input.prepared), {
              signal,
            });
            if (
              !status.supported ||
              status.state !== "ready" ||
              !status.supportsStreaming ||
              !canStream() ||
              !input.hasAudioConsent()
            )
              return;
            return runEnvironmentSpeech(getEnvironmentSpeechStreamUrl(input.prepared), { signal });
          }).catch(() => undefined);
          if (!ticket || !canStream() || !input.hasAudioConsent()) return batch;
          return {
            ...batch,
            preview: openSpeechStream({
              url: ticket,
              options: recordingOptions,
              signal: options.signal,
              canSend: input.hasAudioConsent,
              onText,
              onError: () => {},
            }),
          };
        }
        const streamUrl = new URL(
          await runEnvironmentSpeech(getEnvironmentSpeechStreamUrl(input.prepared), options),
        );
        streamUrl.searchParams.set("provider", "deepgram");
        if (!canStream()) return batch;
        return {
          ...batch,
          streaming: openSpeechStream({
            url: streamUrl.toString(),
            canSend: input.hasAudioConsent,
            options: recordingOptions,
            signal: options.signal,
            onText,
            onError: () => {},
          }),
        };
      }
      const status = await runEnvironmentSpeech(
        getEnvironmentSpeechStatus(input.prepared),
        options,
      );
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
      const url = await runEnvironmentSpeech(
        getEnvironmentSpeechStreamUrl(input.prepared),
        options,
      );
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
          // finish reports the error; keep capturing locally until the user stops, then retry it.
          onError: () => {},
        }),
      };
    } catch {
      throwIfVoiceTranscriptionAborted(options.signal);
      // Batch transcription can still use a fallback if status or streaming preparation failed.
      return { locale: "auto", transcribe: transcribeRecording };
    }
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
  readonly getRecordingContext?: () => {
    ownerKey: string | null;
    label: string | null;
    destination: string;
  };
  readonly getMicrophoneId: () => string | Promise<string>;
  readonly onLevel: (level: number) => void;
  readonly onDurationLimit: () => void;
  readonly onDurationWarning?: () => void;
  readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
}) {
  return createBrowserPcmCapture(input, (options) =>
    prepareAppleSpeechTranscription(input, options),
  );
}

export async function prepareAppleSpeechTranscription(
  input: {
    readonly hasAudioConsent: () => boolean;
    readonly getTranscriptionOptions: () => SpeechTranscriptionOptions;
  },
  { signal }: VoiceTranscriptionOptions,
): Promise<PreparedPcmTranscription> {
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
}

export function showSpeechFallback(destination: string, error: unknown): void {
  toastManager.add({
    type: "warning",
    title: m(msg("Used {destination} for this recording", { destination })),
    description: error instanceof Error ? error.message : String(error),
  });
}

export async function transcribeSavedAudio(input: {
  readonly pcm: Uint8Array;
  readonly prepared: PreparedConnection | null;
  readonly provider?: CloudSpeechProvider | undefined;
  readonly model?: CloudSpeechModelId | undefined;
  readonly recordingOptions: SpeechTranscriptionOptions;
  readonly signal: AbortSignal;
  readonly hasAudioConsent: () => boolean;
  readonly onFallback?: (destination: string, error: unknown) => void;
  readonly preferred?: string | undefined;
  readonly onFallbackWorked?: (provider: string) => void;
}): Promise<string> {
  const { signal, prepared, pcm, recordingOptions } = input;
  const send = async (provider: CloudSpeechProvider | undefined, model?: CloudSpeechModelId) => {
    if (!prepared) throw new Error(m(msg("The transcription environment is unavailable.")));
    const result = await runEnvironmentSpeech(
      provider
        ? transcribeCloudPcm(
            prepared,
            provider,
            pcm,
            recordingOptions,
            input.hasAudioConsent,
            model,
          )
        : transcribeEnvironmentPcm(prepared, pcm, recordingOptions, input.hasAudioConsent),
      { signal },
    );
    return result.text;
  };
  let savedKeys: Promise<Record<string, boolean | undefined>> | undefined;
  const hasKey = async (provider: string) => {
    if (!prepared || !input.hasAudioConsent()) return false;
    savedKeys ??= runEnvironmentSpeech(getCloudSpeechKeys(prepared), { signal }).then(
      (keys) => keys,
      () => ({}),
    );
    return (await savedKeys)[provider] === true;
  };
  const apple = async () => {
    const destination = await prepareAppleSpeechTranscription(
      {
        hasAudioConsent: () => true,
        getTranscriptionOptions: () => recordingOptions,
      },
      { signal },
    );
    const uri = URL.createObjectURL(new Blob([new Uint8Array(pcm)]));
    try {
      return await destination.transcribe(uri, { signal });
    } finally {
      URL.revokeObjectURL(uri);
    }
  };
  const used = (label: string) => (error: unknown) =>
    (input.onFallback ?? showSpeechFallback)(label, error);
  return withSpeechFallback({
    signal,
    preferred: input.preferred,
    onFallbackWorked: input.onFallbackWorked,
    primaryProvider: prepared ? input.provider : "apple",
    primary: () => (prepared ? send(input.provider, input.model) : apple()),
    fallbacks: [
      {
        provider: "groq",
        available: () => hasKey("groq"),
        transcribe: () => send("groq" as CloudSpeechProvider),
        onUsed: used("Groq Whisper"),
      },
      {
        provider: "openrouter",
        available: () => hasKey("openrouter"),
        transcribe: () => send("openrouter", OPENROUTER_WHISPER),
        onUsed: used("OpenRouter Whisper"),
      },
      {
        provider: "apple",
        available: () => Boolean(window.desktopBridge?.appleSpeech),
        transcribe: apple,
        onUsed: used("Apple Speech"),
      },
    ],
  });
}
