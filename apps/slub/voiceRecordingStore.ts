// @effect-diagnostics cryptoRandomUUID:off -- Browser-local recording IDs do not enter an Effect runtime.
export type RecordingSegment = {
  start: number;
  end: number;
  text?: string;
  preview?: string;
  error?: string;
};

export type VoiceRecording = {
  id: string;
  createdAt: number;
  duration: number;
  samples: number;
  chunks: number;
  /** Each chunk's sample count as [samples, run length], so a lost chunk is replaced by silence. */
  chunkSizes: [number, number][];
  sampleRate: number;
  format: "float32-mono";
  ownerKey: string | null;
  label: string | null;
  destination: string;
  status: "recording" | "transcribing" | "done" | "failed" | "interrupted";
  transcript: string;
  rawTranscript?: string;
  editedTranscript?: string;
  lastError: string | null;
  segments: RecordingSegment[];
  /** Only recordings created with a local archive enabled participate. */
  archivePending?: boolean;
};

type RecordingArchive = (
  record: VoiceRecording,
  readChunk: (index: number) => Promise<BlobPart | undefined>,
) => Promise<void>;

export interface RecordingStorage {
  list(): Promise<VoiceRecording[]>;
  put(record: VoiceRecording): Promise<void>;
  append(id: string, index: number, pcm: Float32Array<ArrayBuffer>): Promise<void>;
  appendWithRecord?(
    record: VoiceRecording,
    index: number,
    pcm: Float32Array<ArrayBuffer>,
  ): Promise<void>;
  readChunk(id: string, index: number): Promise<BlobPart | undefined>;
  delete(record: VoiceRecording): Promise<void>;
  /** Marks a recording live in this tab until the returned release runs or the tab dies. */
  hold?(id: string): () => void;
  /** Recordings that some open tab holds live. */
  liveIds?(): Promise<ReadonlySet<string>>;
}

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_BYTES = 200 * 1_024 * 1_024;
const LOCK_PREFIX = "slub-voice-recording:";

function chunkLength(record: VoiceRecording, index: number): number | null {
  let first = 0;
  for (const [samples, count] of record.chunkSizes ?? []) {
    if (index < first + count) return samples;
    first += count;
  }
  return null;
}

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
      const transaction = (await db()).transaction("recordings", "readwrite", {
        durability: "strict",
      });
      const done = transactionDone(transaction);
      transaction.objectStore("recordings").put(record);
      await done;
    },
    async appendWithRecord(record, index, pcm) {
      // A crash must never leave committed audio beyond the last discoverable chunk.
      const transaction = (await db()).transaction(["recordings", "chunks"], "readwrite", {
        durability: "strict",
      });
      const done = transactionDone(transaction);
      transaction.objectStore("chunks").put(pcm.slice().buffer, `${record.id}-${index}.pcm`);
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
      transaction.objectStore("chunks").put(pcm.slice().buffer, name);
      await done;
    },
    async readChunk(id, index) {
      const name = `${id}-${index}.pcm`;
      const fallback = await request<ArrayBuffer | undefined>(
        (await db()).transaction("chunks").objectStore("chunks").get(name),
      );
      if (fallback) return fallback;
      try {
        return await (await (await directory())?.getFileHandle(name))?.getFile();
      } catch {
        return undefined;
      }
    },
    hold(id) {
      const locks = globalThis.navigator?.locks;
      if (!locks) return () => {};
      const held = Promise.withResolvers<void>();
      // The browser frees the lock when the tab closes or crashes, unlike a stored flag.
      void locks.request(LOCK_PREFIX + id, () => held.promise).catch(() => {});
      return held.resolve;
    },
    async liveIds() {
      try {
        const { held = [] } = await navigator.locks.query();
        return new Set(
          held.flatMap((lock) =>
            lock.name?.startsWith(LOCK_PREFIX) ? [lock.name.slice(LOCK_PREFIX.length)] : [],
          ),
        );
      } catch {
        return new Set();
      }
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
  private archiving: Promise<void> = Promise.resolve();
  private archive?: RecordingArchive;
  private initialized: Promise<VoiceRecording[]> | undefined;
  private active = new Set<string>();
  private holds = new Map<string, () => void>();
  /** Recordings another tab was capturing or transcribing when this one loaded. */
  private elsewhere: ReadonlySet<string> = new Set();
  storageFailed = false;

  constructor(private storage: RecordingStorage = browserStorage()) {}

  registerArchive(archive: RecordingArchive) {
    this.archive = archive;
    for (const record of this.records.values()) this.scheduleArchive(record);
  }

  private scheduleArchive(record: VoiceRecording) {
    const { id } = record;
    const archive = this.archive;
    if (
      !archive ||
      !record.archivePending ||
      !record.samples ||
      this.isActive(id) ||
      record.status === "recording" ||
      record.status === "transcribing"
    )
      return;
    // Never queue a large export ahead of microphone writes. A later edit supersedes this snapshot.
    this.archiving = this.archiving
      .then(async () => {
        await this.flush();
        if (this.get(id) !== record || this.isActive(id)) return;
        await archive(
          record,
          async (index) => this.audio.get(id)?.[index] ?? this.storage.readChunk(id, index),
        );
        if (this.get(id) !== record) return;
        const saved = { ...record, archivePending: false };
        this.records.set(id, saved);
        this.enqueue(() => this.storage.put(saved));
        this.publish();
        this.prune();
      })
      .catch(() => {
        // Keep the persisted pending flag and retry on the next launch.
      });
  }

  async flushArchive() {
    await this.archiving;
    await this.flush();
  }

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
        this.elsewhere = (await this.storage.liveIds?.().catch(() => null)) ?? new Set();
        for (const saved of await this.storage.list()) {
          if (this.records.has(saved.id)) continue;
          if (
            (saved.status === "recording" || saved.status === "transcribing") &&
            !this.elsewhere.has(saved.id)
          ) {
            saved.status = "interrupted";
            interrupted.push(saved);
            this.enqueue(() => this.storage.put(saved));
          }
          this.records.set(saved.id, saved);
          this.scheduleArchive(saved);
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
      chunkSizes: [],
      sampleRate: 16_000,
      format: "float32-mono",
      status: "recording",
      transcript: "",
      lastError: null,
      segments: [],
      ...(this.archive ? { archivePending: true } : {}),
    };
    this.acquire(record.id);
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
    return this.active.has(id) || this.elsewhere.has(id);
  }
  acquire(id: string): void {
    this.active.add(id);
    if (!this.holds.has(id)) this.holds.set(id, this.storage.hold?.(id) ?? (() => {}));
  }

  append(id: string, pcm: Float32Array<ArrayBuffer>): void {
    const record = this.get(id);
    if (!record) return;
    this.audio.get(id)?.push(pcm);
    const index = record.chunks;
    const chunkSizes = structuredClone(record.chunkSizes ?? []);
    const last = chunkSizes.at(-1);
    if (last?.[0] === pcm.length) last[1]++;
    else chunkSizes.push([pcm.length, 1]);
    const next = {
      ...record,
      chunks: index + 1,
      chunkSizes,
      samples: record.samples + pcm.length,
      duration: (record.samples + pcm.length) / record.sampleRate,
    };
    this.records.set(id, next);
    this.enqueue(async () => {
      if (this.storage.appendWithRecord) {
        try {
          await this.storage.appendWithRecord(next, index, pcm);
          return;
        } catch {
          // A browser may still have room for an origin-private file.
        }
      }
      try {
        await this.storage.append(id, index, pcm);
      } finally {
        await this.storage.put(next);
      }
    });
    this.publish();
  }

  update(
    id: string,
    patch: Partial<
      Pick<VoiceRecording, "status" | "transcript" | "editedTranscript" | "lastError" | "segments">
    >,
  ): void {
    const record = this.get(id);
    if (!record) return;
    const next = structuredClone({ ...record, ...patch });
    if (patch.transcript !== undefined) next.rawTranscript = patch.transcript;
    if (record.archivePending !== undefined) next.archivePending = true;
    this.records.set(id, next);
    this.enqueue(() => this.storage.put(next));
    this.scheduleArchive(next);
    // Saved audio is enough once every chunk is on disk; keep memory if any write failed.
    if (patch.status === "done")
      this.enqueue(async () => {
        if (!this.storageFailed && this.get(id)?.status === "done") this.audio.delete(id);
      });
    this.publish();
  }

  release(id: string): void {
    this.active.delete(id);
    this.holds.get(id)?.();
    this.holds.delete(id);
    const record = this.get(id);
    if (record) this.scheduleArchive(record);
    this.publish();
    this.prune();
  }

  async read(id: string, start = 0, end?: number): Promise<Blob | null> {
    await this.flush();
    const record = this.get(id);
    if (!record) return null;
    const chunks = this.audio.get(id);
    const limit = end ?? record.samples;
    const parts: BlobPart[] = [];
    let offset = 0;
    for (let index = 0; index < record.chunks; index++) {
      if (offset >= limit) break;
      const samples = chunkLength(record, index);
      if (samples !== null && offset + samples <= start) {
        offset += samples;
        continue;
      }
      const part =
        chunks?.[index] ?? (await this.storage.readChunk(id, index).catch(() => undefined));
      let data = part ? new Blob([part]) : undefined;
      if (!data || (samples !== null && data.size !== samples * 4)) {
        this.storageFailed = true;
        this.publish();
        if (samples === null || end !== undefined) return null;
        // Keep a full download aligned even if a chunk was lost. Never send fake audio on retry.
        data = new Blob([new Float32Array(samples)]);
      }
      parts.push(data.slice(Math.max(0, start - offset) * 4, (limit - offset) * 4));
      offset += data.size / 4;
    }
    return new Blob(parts, { type: "application/octet-stream" });
  }

  delete(id: string): void {
    if (this.isActive(id)) return;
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
      if (this.isActive(record.id) || record.archivePending) continue;
      if (now - record.createdAt <= RETENTION_MS) {
        // Only transcribed audio makes room; failed and interrupted audio waits for expiry or delete.
        if (record.status !== "done" || bytes <= MAX_BYTES) continue;
        // One long recording can exceed the budget; never erase it as soon as capture ends.
        if (record.id === this.snapshot[0]?.id) continue;
      }
      bytes -= record.samples * 4;
      this.delete(record.id);
    }
  }

  flush(): Promise<void> {
    return this.pending;
  }
}

export const voiceRecordings = new VoiceRecordingStore();

export function registerVoiceRecordingArchive(archive: RecordingArchive) {
  voiceRecordings.registerArchive(archive);
}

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
