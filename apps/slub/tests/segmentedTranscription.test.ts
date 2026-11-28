import { expect, it, vi } from "vite-plus/test";
import { createSegmentedTranscription } from "../overrides/segmentedTranscription";

it("transcribes bounded chunks during capture and joins out-of-order replies without losing samples", async () => {
  const replies = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
  const uploaded: Float32Array[] = [];
  const started = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const options = { signal: new AbortController().signal };
  const onError = vi.fn();
  const onText = vi.fn();
  const transcription = createSegmentedTranscription({
    options,
    prepare: async () => ({
      locale: "en",
      async transcribe(uri) {
        const index = uploaded.length;
        uploaded.push(new Float32Array());
        uploaded[index] = new Float32Array(await (await fetch(uri)).arrayBuffer());
        started[index]!.resolve();
        return replies[index]!.promise;
      },
    }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError,
    onText,
  });
  const pcm = new Float32Array(16_000 * 301).fill(0.25);
  pcm[0] = 0.5;
  pcm[16_000 * 240] = 0.75;
  pcm[pcm.length - 1] = 1;
  transcription.feed(pcm);
  await started[0]!.promise;
  expect(uploaded[0]).toHaveLength(16_000 * 240);
  const finished = transcription.finish();
  await started[1]!.promise;
  replies[1]!.resolve("second");
  replies[0]!.resolve("first");
  await expect(finished).resolves.toBe("first second");
  const combined = new Float32Array(pcm.length);
  combined.set(uploaded[0]!);
  combined.set(uploaded[1]!, uploaded[0]!.length);
  expect(combined).toEqual(pcm);
  expect(onError).not.toHaveBeenCalled();
  expect(onText).not.toHaveBeenCalledWith({ committed: "second", tentative: "" });
  expect(onText).toHaveBeenLastCalledWith({ committed: "first second", tentative: "" });
});

it("rotates live streams, warns before backlog stops capture, and ignores audio after cancellation", async () => {
  const options = { signal: new AbortController().signal };
  const streams: Array<{
    samples: number;
    reply: ReturnType<typeof Promise.withResolvers<string>>;
  }> = [];
  const ready = Promise.withResolvers<void>();
  const onWarning = vi.fn();
  const onLimit = vi.fn();
  const transcription = createSegmentedTranscription({
    options,
    prepare: async () => {
      const stream = { samples: 0, reply: Promise.withResolvers<string>() };
      streams.push(stream);
      return {
        locale: "en",
        streaming: {
          feed: (pcm) => {
            stream.samples += pcm.length;
            ready.resolve();
          },
          finish: () => stream.reply.promise,
        },
        transcribe: async () => {
          throw new Error("unexpected batch fallback");
        },
      };
    },
    onWarning,
    onLimit,
    onError: vi.fn(),
  });
  transcription.feed(new Float32Array(16_000 * 240).fill(0.25));
  await ready.promise;
  transcription.feed(new Float32Array(16_000 * 240).fill(0.25));
  expect(onWarning).toHaveBeenCalledOnce();
  expect(onLimit).not.toHaveBeenCalled();
  transcription.feed(new Float32Array(16_000 * 240).fill(0.25));
  expect(onLimit).toHaveBeenCalledOnce();
  const finished = transcription.finish();
  streams.forEach(({ reply }, index) => reply.resolve(String(index)));
  await expect(finished).resolves.toBe("0 1 2");
  expect(streams.map(({ samples }) => samples)).toEqual([16_000 * 240, 16_000 * 240, 16_000 * 240]);

  const abort = new AbortController();
  const prepare = vi.fn(async () => ({ locale: "en", transcribe: async () => "" }));
  const cancelled = createSegmentedTranscription({
    options: { signal: abort.signal },
    prepare,
    onWarning,
    onLimit,
    onError: vi.fn(),
  });
  abort.abort();
  cancelled.feed(new Float32Array(16_000 * 301));
  await expect(cancelled.finish()).rejects.toBe(abort.signal.reason);
  expect(prepare).toHaveBeenCalledOnce();
});
