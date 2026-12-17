import type { SpeechStreamText } from "@t3tools/contracts";

/** IPC channels; the preload edit in overrides.json repeats these strings because it cannot import. */
export const APPLE_SPEECH_LIVE = {
  start: "slub:apple-speech-live-start",
  feed: "slub:apple-speech-live-feed",
  end: "slub:apple-speech-live-end",
  stop: "slub:apple-speech-live-stop",
  text: "slub:apple-speech-live-text",
  done: "slub:apple-speech-live-done",
} as const;

/** `window.slubAppleSpeechLive`, exposed by the desktop preload. */
export interface AppleSpeechLiveBridge {
  /** A session id, or null when this Mac cannot stream (before macOS 26, no helper, bad locale). */
  readonly start: (locale: string) => Promise<number | null>;
  readonly feed: (id: number, pcm: Float32Array) => void;
  /** No more audio: the helper finalizes what it heard, then reports done. */
  readonly end: (id: number) => void;
  readonly stop: (id: number) => void;
  readonly onText: (listener: (id: number, text: SpeechStreamText) => void) => () => void;
  readonly onDone: (listener: (id: number, ok: boolean) => void) => () => void;
}
