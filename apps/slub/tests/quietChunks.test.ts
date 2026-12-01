import { expect, it, vi } from "vite-plus/test";
import { createSegmentedTranscription } from "../overrides/segmentedTranscription";

it("cuts at a quiet frame after 300 ms near thirty seconds and preserves every PCM sample", async () => {
  const uploaded: Float32Array[] = [];
  const first = Promise.withResolvers<void>();
  const capture = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      transcribe: async (uri) => {
        uploaded.push(new Float32Array(await (await fetch(uri)).arrayBuffer()));
        first.resolve();
        return String(uploaded.length);
      },
    }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  const pcm = new Float32Array(16_000 * 35).fill(0.25);
  pcm.fill(0, 16_000 * 31, 16_000 * 31 + 4_800);
  capture.feed(pcm);
  await first.promise;
  expect(uploaded[0]).toHaveLength(16_000 * 31 + 4_800);
  await expect(capture.finish()).resolves.toBe("1 2");
  const stitched = new Float32Array(pcm.length);
  stitched.set(uploaded[0]!);
  stitched.set(uploaded[1]!, uploaded[0]!.length);
  expect(stitched).toEqual(pcm);
});
