// @effect-diagnostics cryptoRandomUUID:off -- Browser-local recording IDs do not enter an Effect runtime.
export type RecordingSegment = {
  start: number;
  end: number;
  text?: string;
  error?: string;
};

export type VoiceRecording = {
  id: string;
  createdAt: number;
  duration: number;
  samples: number;
  chunks: number;
  sampleRate: number;
  format: "float32-mono";
  ownerKey: string | null;
  label: string | null;
  destination: string;
  status: "recording" | "transcribing" | "done" | "failed" | "interrupted";
  transcript: string;
  lastError: string | null;
  segments: RecordingSegment[];
};

export interface RecordingStorage {
  list(): Promise<VoiceRecording[]>;
  put(record: VoiceRecording): Promise<void>;
  append(id: string, index: number, pcm: Float32Array<ArrayBuffer>): Promise<void>;
  read(record: VoiceRecording): Promise<Blob>;
  delete(record: VoiceRecording): Promise<void>;
}

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_BYTES = 200 * 1_024 * 1_024;

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

function browserStorage(): RecordingStorage {
  let database: Promise<IDBDatabase> | undefined;
  const db = () => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("slub-voice-recordings", 1);
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore("recordings", { keyPath: "id" });
        opening.result.createObjectStore("chunks");
      };
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
      opening.onblocked = () => reject(new Error("Recording storage is blocked."));
    }).catch((error: unknown) => {
      database = undefined;
      throw error;
    });
    return database;
  };
  const directory = async () => {
    try {
      return await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("voice-recordings", {
        create: true,
      });
    } catch {
      return null;
    }
  };
  return {
    async list() {
      return request((await db()).transaction("recordings").objectStore("recordings").getAll());
    },
    async put(record) {
      const transaction = (await db()).transaction("recordings", "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore("recordings").put(record);
      await done;
    },
    async append(id, index, pcm) {
      const name = `${id}-${index}.pcm`;
      try {
        const root = await directory();
        if (root) {
          const writer = await (await root.getFileHandle(name, { create: true })).createWritable();
          await writer.write(pcm);
          // Each worklet chunk is half a second; closing commits it before the next chunk.
          await writer.close();
          return;
        }
      } catch {}
      const transaction = (await db()).transaction("chunks", "readwrite");
      const done = transactionDone(transaction);
      transaction.objectStore("chunks").put(pcm.buffer, name);
      await done;
    },
    async read(record) {
      const root = await directory();
      const parts: BlobPart[] = [];
      for (let index = 0; index < record.chunks; index++) {
        const name = `${record.id}-${index}.pcm`;
        const fallback = await request<ArrayBuffer | undefined>(
          (await db()).transaction("chunks").objectStore("chunks").get(name),
        );
        let file: File | undefined;
        try {
          file = await (await root?.getFileHandle(name))?.getFile();
        } catch {}
        const part = fallback ?? file;
        if (!part) throw new Error("A saved audio chunk is unavailable.");
        parts.push(part);
      }
      return new Blob(parts, { type: "application/octet-stream" });
    },
    async delete(record) {
      const root = await directory();
      if (root) {
        for (let index = 0; index < record.chunks; index++) {
          try {
            await root.removeEntry(`${record.id}-${index}.pcm`);
          } catch {}
        }
      }
      const transaction = (await db()).transaction(["chunks", "recordings"], "readwrite");
      const done = transactionDone(transaction);
      for (let index = 0; index < record.chunks; index++)
        transaction.objectStore("chunks").delete(`${record.id}-${index}.pcm`);
      transaction.objectStore("recordings").delete(record.id);
      await done;
    },
  };
}

export class VoiceRecordingStore {
  private records = new Map<string, VoiceRecording>();
  private audio = new Map<string, Float32Array<ArrayBuffer>[]>();
  private listeners = new Set<() => void>();
  private snapshot: readonly VoiceRecording[] = [];
  private pending: Promise<void> = Promise.resolve();
  private initialized: Promise<VoiceRecording[]> | undefined;
  private active = new Set<string>();
  storageFailed = false;

  constructor(private storage: RecordingStorage = browserStorage()) {}

  private enqueue(operation: () => Promise<void>): void {
    this.pending = this.pending.then(operation).catch(() => {
      this.storageFailed = true;
      this.publish();
    });
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly getSnapshot = () => this.snapshot;
  private publish() {
    this.snapshot = [...this.records.values()].sort((a, b) => b.createdAt - a.createdAt);
    for (const listener of this.listeners) listener();
  }

  initialize(): Promise<VoiceRecording[]> {
    this.initialized ??= (async () => {
      const interrupted: VoiceRecording[] = [];
      try {
        for (const saved of await this.storage.list()) {
          if (this.records.has(saved.id)) continue;
          if (saved.status === "recording" || saved.status === "transcribing") {
            saved.status = "interrupted";
            interrupted.push(saved);
            this.enqueue(() => this.storage.put(saved));
          }
          this.records.set(saved.id, saved);
        }
      } catch {
        this.storageFailed = true;
      }
      this.publish();
      this.prune();
      await this.flush();
      return interrupted;
    })();
    return this.initialized;
  }

  create(context: Pick<VoiceRecording, "ownerKey" | "label" | "destination">): string {
    const record: VoiceRecording = {
      ...context,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      duration: 0,
      samples: 0,
      chunks: 0,
      sampleRate: 16_000,
      format: "float32-mono",
      status: "recording",
      transcript: "",
      lastError: null,
      segments: [],
    };
    this.active.add(record.id);
    this.records.set(record.id, record);
    this.audio.set(record.id, []);
    this.enqueue(() => this.storage.put(record));
    this.publish();
    return record.id;
  }

  get(id: string) {
    return this.records.get(id);
  }

  isActive(id: string): boolean {
    return this.active.has(id);
  }
  acquire(id: string): void {
    this.active.add(id);
  }

  append(id: string, pcm: Float32Array<ArrayBuffer>): void {
    const record = this.get(id);
    if (!record) return;
    this.audio.get(id)?.push(pcm);
    const index = record.chunks;
    const next = {
      ...record,
      chunks: index + 1,
      samples: record.samples + pcm.length,
      duration: (record.samples + pcm.length) / record.sampleRate,
    };
    this.records.set(id, next);
    this.enqueue(async () => {
      await this.storage.append(id, index, pcm);
      await this.storage.put(next);
    });
    this.publish();
  }

  update(
    id: string,
    patch: Partial<Pick<VoiceRecording, "status" | "transcript" | "lastError" | "segments">>,
  ): void {
    const record = this.get(id);
    if (!record) return;
    const next = structuredClone({ ...record, ...patch });
    this.records.set(id, next);
    this.enqueue(() => this.storage.put(next));
    this.publish();
  }

  release(id: string): void {
    this.active.delete(id);
    this.publish();
    this.prune();
  }

  async read(id: string): Promise<Blob | null> {
    await this.flush();
    const record = this.get(id);
    if (!record) return null;
    const chunks = this.audio.get(id);
    if (chunks?.length === record.chunks)
      return new Blob(chunks, { type: "application/octet-stream" });
    try {
      return await this.storage.read(record);
    } catch {
      this.storageFailed = true;
      return null;
    }
  }

  delete(id: string): void {
    if (this.active.has(id)) return;
    const record = this.get(id);
    if (!record) return;
    this.enqueue(() => this.storage.delete(record));
    this.records.delete(id);
    this.audio.delete(id);
    this.publish();
  }

  prune(now = Date.now()): void {
    let bytes = this.snapshot.reduce((sum, record) => sum + record.samples * 4, 0);
    for (const record of [...this.snapshot].reverse()) {
      if (this.active.has(record.id)) continue;
      // One long recording can exceed the budget; never erase it as soon as capture ends.
      if (record.id === this.snapshot[0]?.id && now - record.createdAt <= RETENTION_MS) continue;
      if (now - record.createdAt <= RETENTION_MS && bytes <= MAX_BYTES) continue;
      bytes -= record.samples * 4;
      this.delete(record.id);
    }
  }

  flush(): Promise<void> {
    return this.pending;
  }
}

export const voiceRecordings = new VoiceRecordingStore();

export function recordingWav(pcm: ArrayBuffer): Blob {
  const samples = new Float32Array(pcm);
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clamped * (clamped < 0 ? 32_768 : 32_767), true);
  });
  return new Blob([buffer], { type: "audio/wav" });
}
