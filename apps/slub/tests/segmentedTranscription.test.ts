import { expect, it, vi } from "vite-plus/test";
import { createSegmentedTranscription } from "../overrides/segmentedTranscription";

it("shows a local preview within the first half-second and commits only the selected batch result", async () => {
  let update!: (text: { committed: string; tentative: string }) => void;
  const onText = vi.fn();
  const cancel = vi.fn();
  const transcribe = vi.fn(async () => "Final wording.");
  const capture = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    onText,
    onLimit: vi.fn(),
    onWarning: vi.fn(),
    onError: vi.fn(),
    prepare: async (_canStream, publish) => {
      update = publish;
      return {
        locale: "en",
        transcribe,
        preview: {
          cancel,
          feed() {
            publish({ committed: "live", tentative: "live words" });
            publish({ committed: "live", tentative: "live words" });
          },
        },
      };
    },
  });
  capture.feed(new Float32Array(8000).fill(0.1));
  await Promise.resolve();
  expect(onText).toHaveBeenCalledExactlyOnceWith({ committed: "live", tentative: " words" });
  expect(transcribe).not.toHaveBeenCalled();
  await expect(capture.finish()).resolves.toBe("Final wording.");
  update({ committed: "late", tentative: "" });
  expect(onText).toHaveBeenLastCalledWith({ committed: "Final wording.", tentative: "" });
  expect(cancel).toHaveBeenCalledOnce();
  expect(transcribe).toHaveBeenCalledOnce();
});

it("serializes segments, retries only failures, and joins in capture order", async () => {
  const first = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  const uploaded: Float32Array[] = [];
  const onWarning = vi.fn();
  const onLimit = vi.fn();
  const transcribe = vi.fn(async (uri: string) => {
    uploaded.push(new Float32Array(await (await fetch(uri)).arrayBuffer()));
    if (uploaded.length === 1) {
      started.resolve();
      return first.promise;
    }
    if (uploaded.length === 2) throw new Error("quota");
    return uploaded.length === 3 ? "tail" : "middle";
  });
  const transcription = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({ locale: "en", transcribe }),
    onWarning,
    onLimit,
    onError: vi.fn(),
  });
  const pcm = new Float32Array(16_000 * 100).fill(0.25);
  pcm[0] = 0.5;
  pcm[16_000 * 45] = 0.75;
  pcm[pcm.length - 1] = 1;
  transcription.feed(pcm);
  expect(onWarning).toHaveBeenCalledOnce();
  expect(onLimit).not.toHaveBeenCalled();
  await started.promise;
  expect(uploaded).toHaveLength(1);
  expect(uploaded[0]).toHaveLength(16_000 * 45);
  const finished = transcription.finish();
  first.resolve("first");
  await expect(finished).resolves.toBe("first middle tail");
  expect(uploaded.map((part) => part.length)).toEqual([720_000, 720_000, 160_000, 720_000]);
  const joined = new Float32Array(pcm.length);
  joined.set(uploaded[0]!);
  joined.set(uploaded[3]!, 720_000);
  joined.set(uploaded[2]!, 1_440_000);
  // Compare the 1.6 million samples byte-for-byte without materializing a deep diff.
  expect(Buffer.from(joined.buffer).equals(Buffer.from(pcm.buffer))).toBe(true);
});

it("cuts after continuous quiet near 30 seconds and retains a complete streaming copy", async () => {
  const uploaded: number[] = [];
  const batch = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      transcribe: async (uri) => {
        uploaded.push((await (await fetch(uri)).arrayBuffer()).byteLength / 4);
        return "words";
      },
    }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  batch.feed(new Float32Array(16_000 * 29.8).fill(0.25));
  batch.feed(new Float32Array(16_000 * 0.4));
  await expect(batch.finish()).resolves.toBe("words words");
  expect(uploaded).toEqual([16_000 * 30.1, 16_000 * 0.1]);

  const streamReady = Promise.withResolvers<void>();
  const feed = vi.fn(() => streamReady.resolve());
  const transcribe = vi.fn(async () => "recovered words");
  const streaming = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      transcribe,
      streaming: {
        feed,
        finish: async () => {
          throw new Error("network");
        },
      },
    }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  const pcm = new Float32Array([0.2, 0.3, 0.4]);
  streaming.feed(pcm);
  await streamReady.promise;
  expect(new Float32Array(await streaming.recordingBlob()!.arrayBuffer())).toEqual(pcm);
  await expect(streaming.finish()).resolves.toBe("recovered words");
  expect(transcribe).toHaveBeenCalledOnce();
});

it("keeps long streams recording and recovers a failed stream in bounded batch segments", async () => {
  const connected = Promise.withResolvers<void>();
  const sizes: number[] = [];
  const onLimit = vi.fn();
  const capture = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      streaming: {
        feed: () => connected.resolve(),
        finish: async () => {
          throw new Error("stream lost");
        },
      },
      transcribe: async (uri) => {
        sizes.push((await (await fetch(uri)).arrayBuffer()).byteLength / 4);
        return "words";
      },
    }),
    onWarning: vi.fn(),
    onLimit,
    onError: vi.fn(),
  });
  capture.feed(new Float32Array([0.25, 0.25]));
  await connected.promise;
  capture.feed(new Float32Array(16_000 * 301).fill(0.25));
  await capture.finish();
  expect(onLimit).not.toHaveBeenCalled();
  expect(sizes.length).toBe(7);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(16_000 * 45 + 2);
  expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(16_000 * 301 + 2);
});

it("ignores late results from an aborted operation before retrying its saved segments", async () => {
  const abort = new AbortController();
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<string>();
  const onText = vi.fn();
  let calls = 0;
  const capture = createSegmentedTranscription({
    options: { signal: abort.signal },
    prepare: async () => ({
      locale: "en",
      transcribe: async () => {
        if (++calls === 1) {
          started.resolve();
          return late.promise;
        }
        return "fresh";
      },
    }),
    onText,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  capture.feed(new Float32Array(16_000 * 46).fill(0.25));
  await started.promise;
  abort.abort();
  late.resolve("stale words");
  await expect(capture.finish({ signal: new AbortController().signal })).resolves.toBe(
    "fresh fresh",
  );
  expect(onText).not.toHaveBeenCalledWith(expect.objectContaining({ committed: "stale words" }));
});
