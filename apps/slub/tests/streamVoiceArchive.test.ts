import { expect, it } from "vite-plus/test";
import type { DictationArchivePacket } from "@t3tools/contracts";
import type { VoiceRecording } from "../voiceRecordingStore";
import { streamVoiceArchive } from "../streamVoiceArchive";

const record = {
  id: "11111111-2222-4333-8444-555555555555",
  createdAt: Date.now(),
  samples: 320000,
  chunks: 2,
  status: "done",
  duration: 20,
  transcript: "synthetic text",
  editedTranscript: "edit",
  segments: [{ start: 0, end: 16000, text: "example", error: "secret error" }],
  ownerKey: "private",
  destination: "private",
  label: "private",
  lastError: "private",
  sampleRate: 16000,
  format: "float32-mono",
  chunkSizes: [[160000, 2]],
} satisfies VoiceRecording & { editedTranscript: string };

it("sends exact samples in bounded blocks with only dictated words and times", async () => {
  const packets: DictationArchivePacket[] = [];
  const data = new Float32Array(160000).fill(0.33);
  const send = async (p: DictationArchivePacket) => {
    packets.push(p);
    return "ok" as const;
  };
  expect(await streamVoiceArchive(send, record, async (i) => (i ? new Blob([data]) : data))).toBe(
    "ok",
  );
  expect(packets.map((p) => p.kind)).toEqual(["begin", "audio", "audio", "finish"]);
  const first = packets[0];
  if (first?.kind !== "begin") throw new Error("Missing header");
  expect(first.metadata).not.toMatch(/private|secret/);
  expect(JSON.parse(first.metadata)).toMatchObject({
    segments: [{ start: 0, end: 1, text: "example" }],
    editedTranscript: "edit",
  });
  for (const packet of packets) {
    if (packet.kind === "audio")
      expect(Buffer.from(packet.pcm).equals(Buffer.from(data.buffer))).toBe(true);
  }
});

it("rejects missing chunks, torn recordings and failed acknowledgments", async () => {
  for (const fault of ["missing", "short", "refused"]) {
    const sent: string[] = [];
    await expect(
      streamVoiceArchive(
        async (packet) => {
          sent.push(packet.kind);
          return packet.kind === "finish" ? "error" : "ok";
        },
        record,
        async () =>
          fault === "missing" ? undefined : new Float32Array(fault === "short" ? 10 : 160000),
      ),
    ).rejects.toThrow();
    expect(sent.at(-1)).toBe("cancel");
    expect(sent.includes("finish")).toBe(fault === "refused");
  }
});
