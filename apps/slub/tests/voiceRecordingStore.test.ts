import { expect, it, vi } from "vite-plus/test";
import {
  VoiceRecordingStore,
  recordingWav,
  type RecordingStorage,
  type VoiceRecording,
} from "../voiceRecordingStore";
import { retryVoiceRecording } from "../recordingRecovery";

function storage(locks = new Set<string>()): RecordingStorage {
  const records = new Map<string, VoiceRecording>();
  const chunks = new Map<string, Float32Array<ArrayBuffer>[]>();
  return {
    hold: (id) => {
      locks.add(id);
      return () => locks.delete(id);
    },
    liveIds: async () => new Set(locks),
    list: async () => structuredClone([...records.values()]),
    put: async (record) => {
      records.set(record.id, structuredClone(record));
    },
    append: async (id, index, pcm) => {
      const parts = chunks.get(id) ?? [];
      parts[index] = pcm;
      chunks.set(id, parts);
    },
    readChunk: async (id, index) => chunks.get(id)?.[index],
    delete: async (record) => {
      records.delete(record.id);
      chunks.delete(record.id);
    },
  };
}
const context = { ownerKey: "draft", label: "My draft", destination: "OpenRouter" };

it("holds a crashed recording through archive failure and exports later recovery under the same id", async () => {
  const locks = new Set<string>();
  const backend = storage(locks);
  const first = new VoiceRecordingStore(backend);
  first.registerArchive(async () => {});
  const id = first.create(context);
  const pcm = new Float32Array(3200).fill(0.3);
  first.append(id, pcm);
  first.update(id, { transcript: "partial" });
  await first.flush();
  locks.clear();
  const crashed = new VoiceRecordingStore(backend);
  const failed = vi.fn(async () => {
    throw new Error("offline");
  });
  crashed.registerArchive(failed);
  await crashed.initialize();
  await crashed.flushArchive();
  crashed.prune(Number.MAX_SAFE_INTEGER);
  expect(failed).toHaveBeenCalledOnce();
  expect(crashed.get(id)).toMatchObject({ archivePending: true, status: "interrupted" });

  const resumed = new VoiceRecordingStore(backend);
  const exports: [string, string, BlobPart | undefined][] = [];
  resumed.registerArchive(async (record, readChunk) => {
    exports.push([record.id, record.transcript, await readChunk(0)]);
  });
  await resumed.initialize();
  await resumed.flushArchive();
  await retryVoiceRecording(id, async () => "complete", resumed);
  await resumed.flushArchive();
  expect(exports).toEqual([
    [id, "partial", pcm],
    [id, "complete", pcm],
  ]);
  expect(resumed.get(id)?.archivePending).toBe(false);
  resumed.prune(Number.MAX_SAFE_INTEGER);
  expect(resumed.get(id)).toBeUndefined();
});

it("persists chunks and partial text before stop, and recovers interrupted recording after reload", async () => {
  const locks = new Set<string>();
  const backend = storage(locks);
  const first = new VoiceRecordingStore(backend);
  const id = first.create(context);
  const pcm = new Float32Array([0.1, -0.2, 0.3]);
  first.append(id, pcm);
  first.update(id, {
    transcript: "words so far",
    segments: [{ start: 0, end: 2, text: "words so far" }],
  });
  await first.flush();
  // The browser frees a closed tab's locks.
  locks.clear();
  const reloaded = new VoiceRecordingStore(backend);
  const recovered = await reloaded.initialize();
  expect(recovered).toMatchObject([{ id, status: "interrupted", transcript: "words so far" }]);
  expect(new Float32Array(await (await reloaded.read(id))!.arrayBuffer())).toEqual(pcm);
  expect((await backend.list())[0]?.status).toBe("interrupted");
  const wav = new DataView(await recordingWav(pcm.buffer).arrayBuffer());
  expect(wav.getUint32(24, true)).toBe(16_000);
  expect(wav.getUint32(40, true)).toBe(6);
});

it("keeps in-memory audio and text when storage fails and never rejects capture writes", async () => {
  const backend = storage();
  backend.put = async () => {
    throw new Error("disk full");
  };
  backend.append = async () => {
    throw new Error("disk full");
  };
  const store = new VoiceRecordingStore(backend);
  const id = store.create(context);
  const pcm = new Float32Array([0.5]);
  store.append(id, pcm);
  store.update(id, { status: "failed", transcript: "saved words" });
  await expect(store.flush()).resolves.toBeUndefined();
  expect(store.storageFailed).toBe(true);
  expect(store.get(id)?.transcript).toBe("saved words");
  expect(new Float32Array(await (await store.read(id))!.arrayBuffer())).toEqual(pcm);
});

it("prunes oldest recordings by age and size, protects active recordings, and deletes explicitly", async () => {
  const backend = storage();
  const old = new VoiceRecordingStore(backend);
  using _now = vi.spyOn(Date, "now").mockReturnValue(1_000);
  const id = old.create(context);
  old.append(id, new Float32Array([0.2]));
  old.prune(1_000 + 8 * 86_400_000);
  expect(old.get(id)).toBeDefined();
  old.release(id);
  await old.flush();
  const reload = new VoiceRecordingStore(backend);
  await reload.initialize();
  reload.prune(1_000 + 8 * 86_400_000);
  expect(reload.get(id)).toBeUndefined();
  await reload.flush();
  expect(await backend.list()).toEqual([]);

  const large: VoiceRecording = {
    ...old.get(id)!,
    id: "large",
    createdAt: 1_000,
    samples: 60_000_000,
    chunks: 0,
    duration: 3_750,
    format: "float32-mono",
    sampleRate: 16_000,
    ownerKey: null,
    label: null,
    destination: "test",
    status: "done",
    transcript: "",
    lastError: null,
    segments: [],
  };
  await backend.put(large);
  await backend.put({ ...large, id: "newer", createdAt: 2_000, samples: 1 });
  const capped = new VoiceRecordingStore(backend);
  await capped.initialize();
  expect(capped.getSnapshot().map((record) => record.id)).toEqual(["newer"]);
});

it("retries only missing segments, includes a crash tail, and coalesces concurrent retries", async () => {
  const store = new VoiceRecordingStore(storage());
  const id = store.create(context);
  // Four blocks of a tenth of a second, the shortest audio that is ever uploaded.
  const block = 1_600;
  const audio = new Float32Array(block * 4);
  for (let index = 0; index < 4; index++) audio.fill(index + 1, index * block, (index + 1) * block);
  store.append(id, audio);
  store.update(id, {
    status: "failed",
    segments: [
      { start: 0, end: block, text: "first" },
      { start: block, end: block * 3, error: "network" },
    ],
  });
  store.release(id);
  const reply = Promise.withResolvers<string>();
  const uploaded: number[][] = [];
  const transcribe = vi.fn(async (pcm: Uint8Array) => {
    const samples = new Float32Array(pcm.buffer);
    uploaded.push([samples.length, samples[0]!, samples.at(-1)!]);
    return uploaded.length === 1 ? reply.promise : "tail";
  });
  const retry = retryVoiceRecording(id, transcribe, store);
  expect(retryVoiceRecording(id, transcribe, store)).toBe(retry);
  reply.resolve("second");
  await expect(retry).resolves.toBe("first second tail");
  expect(uploaded).toEqual([
    [block * 2, 2, 3],
    [block, 4, 4],
  ]);
  expect(store.get(id)).toMatchObject({ status: "done", transcript: "first second tail" });
  await store.flush();
  store.delete(id);
  expect(store.get(id)).toBeUndefined();
});

function saved(patch: Partial<VoiceRecording> & Pick<VoiceRecording, "id">): VoiceRecording {
  return {
    createdAt: 1_000,
    duration: 0,
    samples: 1,
    chunks: 0,
    chunkSizes: [],
    sampleRate: 16_000,
    format: "float32-mono",
    ownerKey: null,
    label: null,
    destination: "test",
    status: "done",
    transcript: "",
    lastError: null,
    segments: [],
    ...patch,
  };
}

it("makes room only by evicting transcribed audio, never failed or interrupted audio", async () => {
  using _now = vi.spyOn(Date, "now").mockReturnValue(100_000);
  const backend = storage();
  await backend.put(
    saved({ id: "failed", createdAt: 1_000, samples: 30_000_000, status: "failed" }),
  );
  await backend.put(
    saved({ id: "crashed", createdAt: 1_500, samples: 30_000_000, status: "recording" }),
  );
  await backend.put(saved({ id: "done", createdAt: 2_000, samples: 1_000_000 }));
  await backend.put(saved({ id: "newest", createdAt: 3_000 }));
  const store = new VoiceRecordingStore(backend);
  expect((await store.initialize()).map((record) => record.id)).toEqual(["crashed"]);
  expect(store.getSnapshot().map((record) => record.id)).toEqual(["newest", "crashed", "failed"]);
  store.prune(100_000 + 8 * 86_400_000);
  expect(store.getSnapshot()).toEqual([]);
});

it("replaces a chunk whose write failed with silence instead of losing the recording", async () => {
  const backend = storage();
  const append = backend.append;
  backend.append = async (id, index, pcm) => {
    if (index === 1) throw new Error("write failed");
    return append(id, index, pcm);
  };
  const first = new VoiceRecordingStore(backend);
  const id = first.create(context);
  first.append(id, new Float32Array([0.1, 0.2]));
  first.append(id, new Float32Array([0.3, 0.4]));
  first.append(id, new Float32Array([0.5]));
  first.update(id, { status: "failed" });
  first.release(id);
  await first.flush();
  const reloaded = new VoiceRecordingStore(backend);
  await reloaded.initialize();
  const audio = await reloaded.read(id);
  expect(audio && [...new Float32Array(await audio.arrayBuffer())]).toEqual(
    [0.1, 0.2, 0, 0, 0.5].map(Math.fround),
  );
  await expect(reloaded.read(id, 1, 5)).resolves.toBeNull();
});

it("drops in-memory audio once a transcribed recording is safely on disk", async () => {
  const backend = storage();
  const readChunk = vi.spyOn(backend, "readChunk");
  const store = new VoiceRecordingStore(backend);
  const id = store.create(context);
  store.append(id, new Float32Array([0.25]));
  store.update(id, { status: "done" });
  store.release(id);
  await store.flush();
  expect(new Float32Array(await (await store.read(id))!.arrayBuffer())).toEqual(
    new Float32Array([0.25]),
  );
  expect(readChunk).toHaveBeenCalledWith(id, 0);
});

it("leaves another tab's live recording alone and marks it interrupted once that tab is gone", async () => {
  const locks = new Set<string>();
  const backend = storage(locks);
  const capturing = new VoiceRecordingStore(backend);
  const id = capturing.create(context);
  capturing.append(id, new Float32Array([0.5]));
  await capturing.flush();
  const second = new VoiceRecordingStore(backend);
  expect(await second.initialize()).toEqual([]);
  expect((await backend.list())[0]?.status).toBe("recording");
  locks.clear();
  const afterCrash = new VoiceRecordingStore(backend);
  expect(await afterCrash.initialize()).toMatchObject([{ id, status: "interrupted" }]);
});

it("never re-sends a tail too short to hold a word when retrying", async () => {
  const store = new VoiceRecordingStore(storage());
  const id = store.create(context);
  store.append(id, new Float32Array(41).fill(0.5));
  store.update(id, { status: "failed", segments: [] });
  store.release(id);
  const transcribe = vi.fn(async () => "words");
  await expect(retryVoiceRecording(id, transcribe, store)).resolves.toBe("");
  expect(transcribe).not.toHaveBeenCalled();
});

it("keeps the entire preview across a failed repair and checkpoints bounded crash tails", async () => {
  const backend = storage();
  const store = new VoiceRecordingStore(backend);
  const id = store.create(context);
  const block = 45 * 16_000;
  store.append(id, new Float32Array(block * 2 + 3200).fill(0.1));
  store.update(id, { status: "interrupted", transcript: "last live words" });
  store.release(id);
  const lengths: number[] = [];
  const transcribe = async (pcm: Uint8Array) => {
    lengths.push(pcm.byteLength / 4);
    if (lengths.length === 2) throw new Error("unavailable");
    return lengths.length === 1 ? "first" : lengths.length === 3 ? "second" : "last";
  };
  await expect(retryVoiceRecording(id, transcribe, store)).rejects.toThrow("unavailable");
  await store.flush();
  const reloaded = new VoiceRecordingStore(backend);
  await reloaded.initialize();
  expect(reloaded.get(id)?.transcript).toBe("last live words");
  await expect(retryVoiceRecording(id, transcribe, reloaded)).resolves.toBe("first second last");
  expect(lengths).toEqual([block, block, block, 3200]);
  reloaded.update(id, { editedTranscript: "edited words" });
  expect(reloaded.get(id)).toMatchObject({
    transcript: "first second last",
    rawTranscript: "first second last",
    editedTranscript: "edited words",
  });
});
