import { voiceRecordings, type VoiceRecordingStore } from "./voiceRecordingStore";
import {
  completedSegmentText,
  MIN_UPLOAD_SAMPLES,
  SEGMENT_LIMIT,
} from "./overrides/segmentedTranscription";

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
    if (record.status === "done") return record.transcript;
    store.acquire(id);
    store.update(id, { status: "transcribing", lastError: null });
    try {
      if (!record.samples) throw new Error("Saved audio is unavailable.");
      const segments = structuredClone(record.segments);
      for (let start = segments.at(-1)?.end ?? 0; start < record.samples; start += SEGMENT_LIMIT)
        segments.push({ start, end: Math.min(start + SEGMENT_LIMIT, record.samples) });
      store.update(id, { segments });
      for (const segment of segments) {
        if (segment.text !== undefined) continue;
        if (segment.end - segment.start < MIN_UPLOAD_SAMPLES) {
          segment.text = segment.preview ?? "";
          continue;
        }
        const audio = await store.read(id, segment.start, segment.end);
        if (!audio || audio.size !== (segment.end - segment.start) * 4)
          throw new Error("Saved audio is unavailable.");
        segment.text = completedSegmentText(
          segment,
          await transcribe(new Uint8Array(await audio.arrayBuffer())),
        );
        delete segment.error;
        // Keep the full live preview available if a later request fails.
        store.update(id, { segments });
        await store.flush();
      }
      const transcript = segments
        .map((part) => part.text ?? "")
        .filter(Boolean)
        .join(" ");
      const recovered = transcript || record.transcript;
      store.update(id, { status: "done", segments, transcript: recovered, lastError: null });
      await store.flush();
      return recovered;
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
