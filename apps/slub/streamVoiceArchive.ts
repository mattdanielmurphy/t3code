import type { DesktopBridge } from "@t3tools/contracts";
import type { VoiceRecording } from "./voiceRecordingStore";

type Send = NonNullable<DesktopBridge["archiveDictation"]>;

export async function streamVoiceArchive(
  send: Send,
  record: VoiceRecording & { rawTranscript?: string; editedTranscript?: string },
  readChunk: (index: number) => Promise<BlobPart | undefined>,
) {
  const { id, createdAt, samples, status, transcript, rawTranscript, editedTranscript } = record;
  if (record.sampleRate !== 16_000 || record.format !== "float32-mono")
    throw new Error("Unexpected audio format");
  const segments = record.segments.map(({ start, end, text }) => ({
    start: start / record.sampleRate,
    end: end / record.sampleRate,
    text: text ?? "",
  }));
  // No owner, conversation, destination, error messages or unrelated editor text.
  const metadata = JSON.stringify({
    id,
    createdAt,
    samples,
    status,
    transcript,
    rawTranscript,
    editedTranscript,
    segments,
  });
  try {
    if ((await send({ kind: "begin", metadata })) !== "ok") throw new Error("Archive unavailable");
    let total = 0;
    let parts: BlobPart[] = [];
    let bytes = 0;
    async function flush() {
      const data = new Uint8Array(await new Blob(parts).arrayBuffer());
      for (let start = 0; start < data.length; start += 1024 * 1024) {
        const pcm = data.slice(start, start + 1024 * 1024);
        if ((await send({ kind: "audio", pcm })) !== "ok") throw new Error("Archive write failed");
      }
      total += data.length;
      parts = [];
      bytes = 0;
    }
    for (let i = 0; i < record.chunks; i++) {
      const chunk = await readChunk(i);
      if (!chunk || typeof chunk === "string") throw new Error("Missing recording chunk");
      parts.push(chunk);
      bytes += chunk instanceof Blob ? chunk.size : chunk.byteLength;
      if (bytes >= 512 * 1024) await flush();
    }
    if (bytes) await flush();
    if (total !== 4 * samples) throw new Error("Incomplete recording");
    const saved = await send({ kind: "finish" });
    if (saved === "error") throw new Error("Archive rejected recording");
    return saved;
  } catch (error) {
    await send({ kind: "cancel" }).catch(() => {});
    throw error;
  }
}
