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

/**
 * The live preview without "um", "uh", "erm", "hmm" and the like, so the words shown while you talk
 * match the finished text, which drops them too. A capital that started a sentence moves to the word
 * after the filler, and the tentative words keep one space after the committed ones (Deepgram's
 * tentative arrives trimmed, Apple's with its leading space).
 */
export function previewWithoutFillers(text: SpeechStreamText, language?: string): SpeechStreamText {
  const committed = withoutFillers(text.committed, language);
  const tentative = withoutFillers(text.tentative, language);
  return { committed, tentative: committed && tentative ? ` ${tentative}` : tentative };
}

// The server's filler list (apps/server/src/speech/fillerWords.ts), drawn out to any length, plus
// "erm". It is not called directly because it also cuts the "uh" out of "uh-huh" and leaves the
// comma of "broke, hmm." behind. "um", "ah" and "eh" are words in other languages ("um" is
// Portuguese for "one"), so only English drops them.
const ANY_LANGUAGE_FILLERS = String.raw`u+h+m*|u+m{2,}|e+h{2,}|e+h+m+|a+h+m+|h+m+|m{3,}|х+м+|м{3,}`;
const LANGUAGE_FILLERS: Readonly<Record<string, string>> = {
  en: String.raw`u+m+|e+r+m+|a+h+|e+h+`,
  de: String.raw`ä+h+m*`,
  fr: String.raw`e+u+h+`,
};

function fillerPattern(language?: string): RegExp {
  const base = language?.split(/[-_]/, 1)[0]?.toLowerCase() ?? "";
  const words = [ANY_LANGUAGE_FILLERS, LANGUAGE_FILLERS[base]].filter(Boolean).join("|");
  // Not inside a hyphenated word ("uh-huh", "mm-hmm") and not the "hmm" of "mm hmm".
  return new RegExp(
    String.raw`([,;]?)([^\S\r\n]*)(?<![\p{L}\p{N}_'’-])(?<!(?:^|[^\p{L}])m+[^\S\r\n]+)(?:${words})(?![\p{L}\p{N}_'’-])(,|…|\.\.\.)?`,
    "giu",
  );
}

function withoutFillers(text: string, language?: string): string {
  const pattern = fillerPattern(language);
  // Sentences one at a time, so a removed "Um," at a sentence start hands its capital on.
  const pieces = text.split(/((?<=[.!?…])[^\S\r\n]+|[\r\n]+)/u);
  let result = "";
  for (let index = 0; index < pieces.length; index += 2) {
    const piece = pieces[index] ?? "";
    let kept = piece
      .replace(pattern, (match, comma: string, _space, _after, offset: number) => {
        const rest = piece.slice(offset + match.length);
        // A filler ending its sentence takes the comma before it: "it broke, hmm." is "it broke."
        return /^[^\S\r\n]*(?:[.?!]|$)/u.test(rest) ? "" : comma;
      })
      .replace(/[^\S\r\n]{2,}/g, " ")
      .replace(/[^\S\r\n]+([.?!,;])/g, "$1")
      .trim();
    if (!/[\p{L}\p{N}]/u.test(kept)) continue;
    const first = kept.search(/\p{L}/u);
    // Only a plain lowercase word takes the capital, so "iPhone" stays as it is.
    if (
      first >= 0 &&
      /^[^\p{L}]*\p{Lu}/u.test(piece) &&
      /^\p{Ll}+(?!\p{L})/u.test(kept.slice(first))
    ) {
      kept = kept.slice(0, first) + kept.charAt(first).toUpperCase() + kept.slice(first + 1);
    }
    const separator = pieces[index - 1] ?? "";
    result += result ? (/[\r\n]/.test(separator) ? separator : " ") + kept : kept;
  }
  return result;
}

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
