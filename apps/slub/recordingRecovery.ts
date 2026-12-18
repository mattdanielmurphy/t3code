import { voiceRecordings, type VoiceRecordingStore } from "./voiceRecordingStore";
import { MIN_UPLOAD_SAMPLES } from "./overrides/segmentedTranscription";

const retries = new Map<string, Promise<string>>();

export function retryVoiceRecording(
  id: string,
  transcribe: (pcm: Uint8Array) => Promise<string>,
  store: VoiceRecordingStore = voiceRecordings,
): Promise<string> {
  const existing = retries.get(id);
  if (existing) return existing;
  const pending = (async () => {
    const record = store.get(id);
    if (!record || store.isActive(id)) throw new Error("Recording is still active.");
    store.acquire(id);
    store.update(id, { status: "transcribing", lastError: null });
    try {
      const audio = await store.read(id);
      if (!audio || audio.size === 0) throw new Error("Saved audio is unavailable.");
      const pcm = await audio.arrayBuffer();
      const segments = structuredClone(record.segments);
      // A crash can leave a partial segment after the last completed boundary.
      const end = segments.at(-1)?.end ?? 0;
      if (end < record.samples) segments.push({ start: end, end: record.samples });
      for (const segment of segments) {
        if (segment.text !== undefined) continue;
        if (segment.end - segment.start < MIN_UPLOAD_SAMPLES) {
          segment.text = "";
          continue;
        }
        segment.text = (
          await transcribe(new Uint8Array(pcm.slice(segment.start * 4, segment.end * 4)))
        ).trim();
        delete segment.error;
        store.update(id, {
          segments,
          transcript: segments
            .map((part) => part.text ?? "")
            .filter(Boolean)
            .join(" "),
        });
      }
      const transcript = segments
        .map((part) => part.text ?? "")
        .filter(Boolean)
        .join(" ");
      store.update(id, { status: "done", transcript, lastError: null });
      return transcript;
    } catch (error) {
      store.update(id, {
        status: "failed",
        lastError: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      store.release(id);
    }
  })();
  retries.set(id, pending);
  void pending
    .finally(() => {
      retries.delete(id);
    })
    .catch(() => {});
  return pending;
}
