import { expect, it, vi } from "vite-plus/test";
import {
  VoiceRecordingStore,
  recordingWav,
  type RecordingStorage,
  type VoiceRecording,
} from "../voiceRecordingStore";
import { retryVoiceRecording } from "../recordingRecovery";

function storage(): RecordingStorage {
  const records = new Map<string, VoiceRecording>();
  const chunks = new Map<string, Float32Array<ArrayBuffer>[]>();
  return {
    list: async () => structuredClone([...records.values()]),
    put: async (record) => {
      records.set(record.id, structuredClone(record));
    },
    append: async (id, index, pcm) => {
      const parts = chunks.get(id) ?? [];
      parts[index] = pcm;
      chunks.set(id, parts);
    },
    read: async (record) => new Blob(chunks.get(record.id)),
    delete: async (record) => {
      records.delete(record.id);
      chunks.delete(record.id);
    },
  };
}
const context = { ownerKey: "draft", label: "My draft", destination: "OpenRouter" };

it("persists chunks and partial text before stop, and recovers interrupted recording after reload", async () => {
  const backend = storage();
  const first = new VoiceRecordingStore(backend);
  const id = first.create(context);
  const pcm = new Float32Array([0.1, -0.2, 0.3]);
  first.append(id, pcm);
  first.update(id, {
    transcript: "words so far",
    segments: [{ start: 0, end: 2, text: "words so far" }],
  });
  await first.flush();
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
  store.append(id, new Float32Array([1, 2, 3, 4]));
  store.update(id, {
    status: "failed",
    segments: [
      { start: 0, end: 1, text: "first" },
      { start: 1, end: 3, error: "network" },
    ],
  });
  store.release(id);
  const reply = Promise.withResolvers<string>();
  const uploaded: number[][] = [];
  const transcribe = vi.fn(async (pcm: Uint8Array) => {
    uploaded.push([...new Float32Array(pcm.buffer)]);
    return uploaded.length === 1 ? reply.promise : "tail";
  });
  const retry = retryVoiceRecording(id, transcribe, store);
  expect(retryVoiceRecording(id, transcribe, store)).toBe(retry);
  reply.resolve("second");
  await expect(retry).resolves.toBe("first second tail");
  expect(uploaded).toEqual([[2, 3], [4]]);
  expect(store.get(id)).toMatchObject({ status: "done", transcript: "first second tail" });
  await store.flush();
  store.delete(id);
  expect(store.get(id)).toBeUndefined();
});
