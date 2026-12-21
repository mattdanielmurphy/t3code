import { create } from "zustand";
import { msg } from "gt-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { speakableText, speechChunks } from "@t3tools/client-runtime/read-aloud";
import { synthesizeSpeech } from "@t3tools/client-runtime/voice-input";
import { m } from "./i18n/messages";
import { getClientSettings, persistClientSettingsPatch } from "./hooks/useSettings";
import { runEnvironmentSpeech } from "./speech/runEnvironmentSpeech";

export const useReadAloud = create<{
  completion: { environmentId: string; threadId: string; runId: string } | null;
  phase: "idle" | "loading" | "playing" | "paused-after-first-paragraph" | "error";
  messageId: string | null;
  error: string | null;
}>(() => ({ phase: "idle", messageId: null, error: null, completion: null }));
let playback: {
  controller: AbortController;
  audio: HTMLAudioElement;
  urls: Set<string>;
  paragraphs: ReturnType<typeof speechChunks>;
  index: number;
  firstOnly: boolean;
  prepared: PreparedConnection;
  next?: Promise<Blob> | undefined;
} | null = null;
const suppressions = new Set<symbol>();
const sentHere = new Map<string, string>();

export function isReadAloudSuppressed() {
  return suppressions.size > 0;
}

export function suppressReadAloud(): () => void {
  const token = Symbol("readAloudSuppression");
  suppressions.add(token);
  sentHere.clear();
  stopReadAloud();
  return () => {
    suppressions.delete(token);
  };
}

export function stopReadAloud() {
  const previous = playback;
  playback = null;
  if (previous) {
    previous.controller.abort();
    previous.audio.pause();
    previous.audio.removeAttribute("src");
    previous.audio.load();
    for (const url of previous.urls) URL.revokeObjectURL(url);
    previous.urls.clear();
  }
  useReadAloud.setState({ phase: "idle", messageId: null, error: null, completion: null });
}
const load = (current: NonNullable<typeof playback>, index: number) =>
  runEnvironmentSpeech(synthesizeSpeech(current.prepared, current.paragraphs[index]!.text), {
    signal: current.controller.signal,
  }).then((bytes) => new Blob([new Uint8Array(bytes)], { type: "audio/mpeg" }));
async function playParagraph(current: NonNullable<typeof playback>) {
  useReadAloud.setState({ phase: "loading" });
  try {
    const blob = await (current.next ?? load(current, current.index));
    current.next = undefined;
    if (playback !== current || isReadAloudSuppressed()) return;
    const url = URL.createObjectURL(blob);
    current.urls.add(url);
    current.audio.src = url;
    current.audio.onended = () => {
      if (current.urls.delete(url)) URL.revokeObjectURL(url);
      if (playback !== current || isReadAloudSuppressed()) return;
      current.index++;
      if (current.index >= current.paragraphs.length) stopReadAloud();
      else if (current.firstOnly && current.paragraphs[current.index - 1]!.lastInParagraph) {
        current.firstOnly = false;
        useReadAloud.setState({ phase: "paused-after-first-paragraph" });
      } else void playParagraph(current);
    };
    current.audio.onerror = () => fail(current);
    await current.audio.play();
    if (playback !== current || isReadAloudSuppressed()) return;
    useReadAloud.setState({ phase: "playing" });
    if (current.index + 1 < current.paragraphs.length) {
      current.next = load(current, current.index + 1);
      // Observe rejection immediately; it is surfaced when that paragraph is requested.
      void current.next.catch(() => undefined);
    }
  } catch {
    fail(current);
  }
}
function fail(current: NonNullable<typeof playback>) {
  if (playback !== current) return;
  const messageId = useReadAloud.getState().messageId;
  stopReadAloud();
  useReadAloud.setState({
    phase: "error",
    messageId,
    error: m(msg("Couldn’t read this reply. Check Speechify in Settings → Voice, then try again.")),
  });
}
export function startReadAloud(
  prepared: PreparedConnection,
  messageId: string,
  markdown: string,
  firstOnly = false,
) {
  if (isReadAloudSuppressed()) return;
  stopReadAloud();
  const paragraphs = speechChunks(speakableText(markdown));
  if (!paragraphs.length) return;
  const current = {
    controller: new AbortController(),
    audio: new Audio(),
    urls: new Set<string>(),
    paragraphs,
    index: 0,
    firstOnly,
    prepared,
  };
  playback = current;
  useReadAloud.setState({ phase: "loading", messageId, error: null });
  void playParagraph(current);
}
/** Auto-read honours the "Stop after the first paragraph" setting; off reads the whole reply. */
export function startAutoReadAloud(
  prepared: PreparedConnection,
  messageId: string,
  markdown: string,
) {
  if (isReadAloudSuppressed()) return;
  startReadAloud(prepared, messageId, markdown, getClientSettings().readAloudFirstParagraphOnly);
}
export function continueReadAloud() {
  if (isReadAloudSuppressed()) return;
  if (playback && useReadAloud.getState().phase === "paused-after-first-paragraph")
    void playParagraph(playback);
}
export function autoReadPaused(until: number | null, now = Date.now()) {
  return until !== null && (until === 0 || until > now);
}
export function snoozeReadAloud(duration: "hour" | "forever" | "resume") {
  void persistClientSettingsPatch({
    readAloudSnoozedUntil:
      duration === "resume" ? null : duration === "forever" ? 0 : Date.now() + 3_600_000,
  });
}
export function rememberReadAloudSend(environmentId: string, threadId: string, messageId: string) {
  stopReadAloud();
  if (isReadAloudSuppressed()) return;
  sentHere.set(messageId, `${environmentId}:${threadId}`);
  if (sentHere.size > 500) sentHere.delete(sentHere.keys().next().value!);
}
export function consumeReadAloudSend(environmentId: string, threadId: string, messageId: string) {
  const key = `${environmentId}:${threadId}`;
  const matches = sentHere.get(messageId) === key;
  sentHere.delete(messageId);
  if (isReadAloudSuppressed()) return false;
  const settings = getClientSettings();
  return (
    matches && settings.readAloudAutomatically && !autoReadPaused(settings.readAloudSnoozedUntil)
  );
}

export function noteReadAloudCompletion(environmentId: string, threadId: string, runId: string) {
  if (isReadAloudSuppressed()) return;
  useReadAloud.setState({ completion: { environmentId, threadId, runId } });
}
