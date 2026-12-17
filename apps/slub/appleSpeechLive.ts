import type { SpeechStreamText } from "@t3tools/contracts";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "../web/src/speech/appleSpeech";
import type { AppleSpeechLiveBridge } from "./appleSpeechLiveContract";

declare global {
  interface Window {
    readonly slubAppleSpeechLive?: AppleSpeechLiveBridge;
  }
}

/** A live preview running beside the recording; it never decides the final transcript. */
export type LiveTranscription = {
  readonly feed: (pcm: Float32Array) => void;
  /** End of audio: keep showing words until the preview finalizes what it heard. */
  readonly close: () => void;
  /** Stop now, without a final result. */
  readonly cancel: () => void;
};

export type StartLiveTranscription = (input: {
  readonly onText: (text: SpeechStreamText) => void;
  /** The preview stopped before it finished; the caller shows its own text again. */
  readonly onFail: () => void;
}) => LiveTranscription | null;

/** The Apple Speech locale for a Voice language setting, matching the batch Apple path. */
export function appleLiveLocale(speechLanguage: string): string {
  const system = window.desktopBridge?.getPreferredSystemLanguages?.() ?? [];
  return (
    resolveAppleSpeechLocale(readAppleSpeechLocales(), speechLanguage, system) ?? navigator.language
  );
}

/**
 * Word-by-word preview from Apple's on-device recognizer (macOS 26+ desktop only). Audio that
 * arrives before the helper starts is queued, so the preview covers the whole recording.
 */
export function startAppleLive(input: {
  readonly locale: string;
  readonly onText: (text: SpeechStreamText) => void;
  readonly onFail: () => void;
  readonly bridge?: AppleSpeechLiveBridge | undefined;
}): LiveTranscription | null {
  const bridge = input.bridge ?? window.slubAppleSpeechLive;
  if (!bridge) return null;
  let id: number | null = null;
  let queued: Float32Array[] | null = [];
  let closed = false;
  let over = false;
  const release = () => {
    over = true;
    queued = null;
    offText();
    offDone();
  };
  const fail = () => {
    if (over) return;
    release();
    input.onFail();
  };
  const offText = bridge.onText((from, text) => {
    if (from === id && !over) input.onText(text);
  });
  const offDone = bridge.onDone((from, ok) => {
    if (from !== id) return;
    if (ok && closed) release();
    else fail();
  });
  bridge.start(input.locale).then((value) => {
    if (over) {
      if (value !== null) bridge.stop(value);
      return;
    }
    if (value === null) return fail();
    id = value;
    for (const pcm of queued ?? []) bridge.feed(value, pcm);
    queued = null;
    if (closed) bridge.end(value);
  }, fail);
  return {
    feed(pcm) {
      if (over || closed) return;
      if (id === null) queued?.push(pcm);
      else bridge.feed(id, pcm);
    },
    close() {
      if (over || closed) return;
      closed = true;
      if (id !== null) bridge.end(id);
    },
    cancel() {
      if (over) return;
      if (id !== null) bridge.stop(id);
      release();
    },
  };
}
