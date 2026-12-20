import { expect, it, vi } from "vite-plus/test";
import { createSegmentedTranscription } from "../overrides/segmentedTranscription";
import { retryVoiceRecording } from "../recordingRecovery";
import { VoiceRecordingStore, type VoiceRecording } from "../voiceRecordingStore";

it("streams past twelve minutes, survives double Escape during finish, and resumes only the tail", async () => {
  const records = new Map<string, VoiceRecording>();
  const chunks: Float32Array<ArrayBuffer>[] = [];
  const backend = {
    list: async () => structuredClone([...records.values()]),
    put: async (record: VoiceRecording) => {
      records.set(record.id, structuredClone(record));
    },
    append: async (_id: string, index: number, pcm: Float32Array<ArrayBuffer>) => {
      chunks[index] = pcm;
    },
    readChunk: vi.fn(async (_id: string, index: number) => chunks[index]),
    delete: async () => {},
  };
  const store = new VoiceRecordingStore(backend);
  const id = store.create({ ownerKey: "draft", label: null, destination: "test" });
  const abort = new AbortController();
  const last = Promise.withResolvers<string>();
  const stopping = Promise.withResolvers<void>();
  const samples: number[] = [];
  const onText = vi.fn();
  const transcribe = vi.fn(async () => "unexpected upload");
  const session = createSegmentedTranscription({
    recordingId: id,
    store,
    options: { signal: abort.signal },
    prepare: async (_canStream, preview) => {
      const n = samples.length;
      samples.push(0);
      return {
        locale: "en",
        transcribe,
        streaming: {
          feed: (pcm) => {
            samples[n] = samples[n]! + pcm.length;
            if (samples[n]! > 600 * 16_000) throw new Error("relay deadline");
            preview({ committed: "", tentative: "live-" + n });
          },
          finish: async () => {
            if (n === 16) {
              stopping.resolve();
              return last.promise;
            }
            return "part-" + n;
          },
        },
      };
    },
    onText,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  for (let i = 0; i < 1441; i++) {
    session.feed(new Float32Array(i === 1440 ? 2135 : 8000).fill((i + 1) / 2048));
    await store.flush();
  }
  const prefix = Array.from({ length: 16 }, (_, i) => "part-" + i).join(" ");
  expect(onText.mock.lastCall?.[0]).toMatchObject({
    committed: prefix,
    tentative: expect.stringContaining("live-16"),
  });
  expect(samples).toEqual([...Array(16).fill(720000), 2135]);
  const finishing = session.finish();
  await stopping.promise;
  abort.abort();
  abort.abort();
  last.resolve("late answer");
  await expect(finishing).rejects.toBeDefined();
  await store.flush();
  expect(transcribe).not.toHaveBeenCalled();
  const reloaded = new VoiceRecordingStore(backend);
  await reloaded.initialize();
  expect(reloaded.get(id)).toMatchObject({
    status: "interrupted",
    samples: 11522135,
    chunks: 1441,
    transcript: prefix + " live-16",
  });
  const recover = vi.fn(async (pcm: Uint8Array) => {
    expect(new Float32Array(pcm.buffer)).toEqual(chunks[1440]);
    return "The final sentence was recovered.";
  });
  await expect(retryVoiceRecording(id, async () => "", reloaded)).rejects.toBeDefined();
  expect(reloaded.get(id)).toMatchObject({ status: "failed", transcript: prefix + " live-16" });
  backend.readChunk.mockClear();
  await expect(retryVoiceRecording(id, recover, reloaded)).resolves.toBe(
    prefix + " The final sentence was recovered.",
  );
  expect(recover).toHaveBeenCalledOnce();
  expect(backend.readChunk).toHaveBeenCalledOnce();
  expect(onText.mock.lastCall?.[0].committed).not.toContain("late answer");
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
  expect(joined).toEqual(pcm);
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
  const pcm = new Float32Array(1_600).fill(0.3);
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

function fakeLive() {
  const live = { feed: vi.fn(), close: vi.fn(), cancel: vi.fn() };
  let preview: Parameters<
    NonNullable<Parameters<typeof createSegmentedTranscription>[0]["live"]>
  >[0];
  return {
    live,
    start: (input: typeof preview) => {
      preview = input;
      return live;
    },
    get preview() {
      return preview;
    },
  };
}

it("lets live words own the preview while batch segments transcribe quietly", async () => {
  const fake = fakeLive();
  const onText = vi.fn();
  const transcription = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({ locale: "en", transcribe: async () => "batch words" }),
    live: fake.start,
    onText,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  const loud = new Float32Array(16_000 * 29.8).fill(0.25);
  transcription.feed(loud);
  expect(fake.live.feed).toHaveBeenCalledWith(loud);
  fake.preview.onText({ committed: "live", tentative: " wor" });
  transcription.feed(new Float32Array(16_000 * 0.4));
  const finished = transcription.finish();
  expect(fake.live.close).toHaveBeenCalledOnce();
  await expect(finished).resolves.toBe("batch words batch words");
  expect(onText.mock.calls).toEqual([[{ committed: "live", tentative: " wor" }]]);
  expect(fake.live.cancel).toHaveBeenCalled();
});

it("keeps the last live words visible until batch text replaces them", async () => {
  const fake = fakeLive();
  const onText = vi.fn();
  const transcription = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({ locale: "en", transcribe: async () => "batch words" }),
    live: fake.start,
    onText,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  transcription.feed(new Float32Array(16_000).fill(0.25));
  fake.preview.onText({ committed: "live", tentative: "" });
  fake.preview.onFail();
  expect(onText).toHaveBeenLastCalledWith({ committed: "live", tentative: "" });
  transcription.feed(new Float32Array(16_000).fill(0.25));
  expect(fake.live.feed).toHaveBeenCalledOnce();
  await expect(transcription.finish()).resolves.toBe("batch words");
  expect(onText).toHaveBeenLastCalledWith({ committed: "batch words", tentative: "" });
});

it("continues streaming after a disconnect while a previous segment is still being recovered", async () => {
  const repair = Promise.withResolvers<string>();
  const connected = Promise.withResolvers<void>();
  const resumed = Promise.withResolvers<void>();
  const preview = vi.fn();
  let count = 0;
  const transcribe = vi.fn(async () => repair.promise);
  const capture = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async (_, onText, _options, fail) => {
      const first = ++count === 1;
      return {
        locale: "en",
        transcribe,
        streaming: {
          feed: () => {
            onText({ committed: first ? "partial" : "next", tentative: "" });
            if (first) {
              fail();
              connected.resolve();
            } else resumed.resolve();
          },
          finish: async () => (first ? "incomplete" : "next"),
        },
      };
    },
    onText: preview,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  capture.feed(new Float32Array(48000).fill(0.2));
  await connected.promise;
  capture.feed(new Float32Array(8000).fill(0.2));
  await resumed.promise;
  expect(preview.mock.lastCall?.[0].committed).toBe("partial next");
  repair.resolve("recovered");
  await expect(capture.finish()).resolves.toBe("recovered next");
  expect(transcribe).toHaveBeenCalledOnce();
});

it("drops the live preview for destinations that stream their own words or are cancelled", async () => {
  const streamingLive = fakeLive();
  const streaming = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      transcribe: async () => "",
      streaming: { feed: vi.fn(), finish: async () => "streamed" },
    }),
    live: streamingLive.start,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  await expect(streaming.finish()).resolves.toBe("streamed");
  expect(streamingLive.live.cancel).toHaveBeenCalled();

  const abortedLive = fakeLive();
  const controller = new AbortController();
  createSegmentedTranscription({
    options: { signal: controller.signal },
    prepare: async () => ({ locale: "en", transcribe: async () => "" }),
    live: abortedLive.start,
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  controller.abort();
  expect(abortedLive.live.cancel).toHaveBeenCalledOnce();
});

it("never uploads a recording too short to hold a word (Groq answers 400 below 0.01 s)", async () => {
  // 2026-12-17: AirPods switching to their microphone left recordings of 20–106 samples; every
  // destination failed on them and the fallbacks hid the real problem.
  const transcribe = vi.fn(async () => "words");
  const tiny = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({ locale: "en", transcribe }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  tiny.feed(new Float32Array(41).fill(0.25));
  await expect(tiny.finish()).resolves.toBe("");
  expect(transcribe).not.toHaveBeenCalled();

  // A long recording whose stop lands just after a quiet-boundary cut leaves a tiny tail; only the
  // real segment is uploaded.
  const uploaded: number[] = [];
  const long = createSegmentedTranscription({
    options: { signal: new AbortController().signal },
    prepare: async () => ({
      locale: "en",
      transcribe: async (uri) => {
        uploaded.push((await (await fetch(uri)).arrayBuffer()).byteLength / 4);
        return "speech";
      },
    }),
    onWarning: vi.fn(),
    onLimit: vi.fn(),
    onError: vi.fn(),
  });
  long.feed(new Float32Array(16_000 * 30).fill(0.25));
  long.feed(new Float32Array(16_000 * 0.35));
  long.feed(new Float32Array(41).fill(0.25));
  await expect(long.finish()).resolves.toBe("speech");
  expect(uploaded).toEqual([16_000 * 30 + 4_800]);
});
