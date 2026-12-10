import type {
  TaskDraft,
  TaskDraftContent,
  TaskDraftEvent,
  TaskDraftSave,
  TaskDraftChange,
} from "./taskDraftContract.ts";
import { hashTelemetryId } from "@t3tools/shared/telemetryId";
import {
  formatComposerContextHref,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import type { ComposerContextId } from "@t3tools/contracts";

/** Uploaded attachments must be in the same order as the local draft snapshot. */
export function withUploadedTaskDraftAttachments(
  content: TaskDraftContent,
  attachments: TaskDraftContent["attachments"],
): TaskDraftContent {
  // Receiving clients use the server ids as their local ids. Rebind the links in the
  // synced copy so those clients can render the chips and send matching context records.
  const contextIds = new Map<ComposerContextId, ComposerContextId>();
  for (const [index, source] of content.attachments.entries()) {
    const uploaded = attachments[index];
    if (uploaded?.type !== source.type || uploaded.id === source.id) continue;
    contextIds.set(
      toKindScopedComposerContextId(source.type, source.id),
      toKindScopedComposerContextId(uploaded.type, uploaded.id),
    );
  }
  const text =
    contextIds.size === 0
      ? content.text
      : replaceComposerContextReferences(content.text, ({ source, kind, contextId }) => {
          if (kind !== "image" && kind !== "file") return source;
          const uploadedId = contextIds.get(contextId);
          if (uploadedId === undefined) return source;
          return (
            source.slice(0, source.lastIndexOf("](") + 2) +
            formatComposerContextHref(kind, uploadedId) +
            ")"
          );
        });
  return { ...content, text, attachments };
}

export interface LocalTaskDraft {
  readonly id: string;
  readonly environmentId: string;
  readonly signature: string;
  readonly content: TaskDraftContent;
}
interface Entry {
  environmentId: string;
  revision: number;
  signature: string | null;
  deleted: boolean;
  lastLocal?: LocalTaskDraft;
  sentThreadId?: string;
  pending?: { input: TaskDraftSave | TaskDraftChange; signature: string | null };
}
export interface TaskDraftSyncState {
  readonly deviceId: string;
  readonly entries: Record<string, Entry>;
  outbox?: Array<{ environmentId: string; input: TaskDraftSave | TaskDraftChange }>;
}
export interface TaskDraftBridgeAdapter {
  readonly device: string;
  readonly snapshot: () => ReadonlyMap<string, LocalTaskDraft>;
  readonly isPromoting?: (id: string) => boolean;
  readonly persist: (state: TaskDraftSyncState) => Promise<void>;
  readonly save: (environmentId: string, input: TaskDraftSave) => Promise<TaskDraft>;
  readonly change: (environmentId: string, input: TaskDraftChange) => Promise<TaskDraft>;
  readonly prepare: (local: LocalTaskDraft) => Promise<TaskDraftContent>;
  readonly apply: (
    draft: TaskDraft,
    environmentId: string,
    guard: () => boolean,
  ) => Promise<boolean>;
  readonly remove: (id: string) => void;
  readonly cleared?: (draft: TaskDraft, undo: () => Promise<void>) => void;
  readonly uuid: () => string;
}

/** Both clients keep their existing store; only new-task records cross this boundary. */
export class TaskDraftBridge {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private disposed = false;
  private applying = new Set<string>();
  private remote = new Map<string, TaskDraft>();
  private observed = new Map<string, string>();
  private serialPersistence: Promise<void> = Promise.resolve();
  private failures = 0;

  constructor(
    readonly state: TaskDraftSyncState,
    private readonly adapter: TaskDraftBridgeAdapter,
  ) {}

  private persist() {
    const snapshot = JSON.parse(JSON.stringify(this.state)) as TaskDraftSyncState;
    const write = this.serialPersistence.catch(() => {}).then(() => this.adapter.persist(snapshot));
    this.serialPersistence = write;
    return write;
  }

  localChanged() {
    if (this.disposed) return;
    const locals = this.adapter.snapshot();
    let changed = false;
    const observed = new Map<string, string>();
    for (const local of locals.values()) {
      const fingerprint = `${local.environmentId}:${local.signature}`;
      observed.set(local.id, fingerprint);
      if (this.applying.has(local.id)) continue;
      if (this.observed.get(local.id) !== fingerprint) changed = true;
      const entry = (this.state.entries[local.id] ??= {
        environmentId: local.environmentId,
        revision: 0,
        signature: null,
        deleted: false,
      });
      if (entry.environmentId !== local.environmentId) {
        const outbox = (this.state.outbox ??= []);
        if (entry.pending)
          outbox.push({ environmentId: entry.environmentId, input: entry.pending.input });
        if (entry.revision > 0 || entry.pending)
          outbox.push({
            environmentId: entry.environmentId,
            input: { id: local.id, operationId: this.adapter.uuid(), action: "discard" },
          });
        this.state.entries[local.id] = {
          environmentId: local.environmentId,
          revision: 0,
          signature: null,
          deleted: false,
          lastLocal: local,
        };
        this.remote.delete(local.id);
        continue;
      }
      entry.lastLocal = local;
    }
    for (const id of this.observed.keys())
      if (!locals.has(id) && !this.applying.has(id)) changed = true;
    this.observed = observed;
    // The content itself is already durable in the client's composer store. Persist the revision
    // before a request so a process death or a lost reply cannot turn a retry into an overwrite.
    if (changed) void this.persist().catch(() => {});
    if (!changed && !this.hasPendingWork()) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 1_000);
  }

  markSent(id: string, threadId: string) {
    const entry = this.state.entries[id];
    // The composer keeps sent drafts' redirects for good and calls this on every store change.
    // Once the server has the draft as gone, marking it again would re-send "sent" on every
    // keystroke and skip the save debounce (2026-12-03: ~10k revisions on three old drafts).
    if (entry && !entry.deleted && entry.sentThreadId !== threadId) {
      entry.sentThreadId = threadId;
      this.localChanged();
      void this.flush();
    }
  }

  mergeTabState(peer: TaskDraftSyncState) {
    if (peer.deviceId !== this.state.deviceId) return;
    for (const [id, saved] of Object.entries(peer.entries)) {
      const entry = this.state.entries[id];
      const local = this.adapter.snapshot().get(id);
      if (
        entry &&
        !entry.pending &&
        saved.revision > entry.revision &&
        saved.environmentId === entry.environmentId &&
        saved.signature === (local?.signature ?? null)
      ) {
        entry.revision = saved.revision;
        entry.signature = saved.signature;
        entry.deleted = saved.deleted;
      }
    }
  }

  private operationId(id: string, revision: number, content: TaskDraftContent) {
    return revision === 0
      ? `import:${this.state.deviceId}:${id}`
      : `save:${hashTelemetryId(JSON.stringify([this.state.deviceId, id, revision, content]))}`;
  }

  private hasPendingWork() {
    if (this.state.outbox?.length) return true;
    const locals = this.adapter.snapshot();
    return Object.entries(this.state.entries).some(([id, entry]) => {
      if (this.adapter.isPromoting?.(id)) return false;
      const local = locals.get(id);
      return (
        entry.pending ||
        entry.sentThreadId ||
        (local ? local.signature !== entry.signature : !entry.deleted)
      );
    });
  }

  async receive(environmentId: string, event: TaskDraftEvent) {
    for (const draft of event.drafts) {
      const owner = this.state.entries[draft.id];
      if (owner && owner.environmentId !== environmentId) continue;
      const previous = this.remote.get(draft.id);
      if (previous && previous.revision > draft.revision) continue;
      this.remote.set(draft.id, draft);
      if (this.adapter.isPromoting?.(draft.id)) continue;
      const local = this.adapter.snapshot().get(draft.id);
      const entry = this.state.entries[draft.id];
      // A pending save keeps its original revision, including while attachment uploads finish.
      if (entry?.pending || (local && entry && entry.signature !== local.signature)) continue;
      if (entry?.sentThreadId) continue;
      if (!local && entry && !entry.deleted && entry.signature !== null) continue;
      if (local && !entry) continue;
      if (entry && draft.revision < entry.revision) continue;
      if (draft.deletedAt !== null) {
        this.applying.add(draft.id);
        try {
          this.adapter.remove(draft.id);
        } finally {
          this.applying.delete(draft.id);
        }
        this.state.entries[draft.id] = {
          environmentId,
          revision: draft.revision,
          signature: null,
          deleted: true,
        };
        if (local) this.adapter.cleared?.(draft, () => this.restore(environmentId, draft.id));
        continue;
      }
      const signature = local?.signature;
      this.applying.add(draft.id);
      try {
        const applied = await this.adapter.apply(
          draft,
          environmentId,
          () =>
            this.remote.get(draft.id)?.revision === draft.revision &&
            !this.adapter.isPromoting?.(draft.id) &&
            this.adapter.snapshot().get(draft.id)?.signature === signature &&
            !this.state.entries[draft.id]?.pending,
        );
        if (applied)
          this.state.entries[draft.id] = {
            environmentId,
            revision: draft.revision,
            signature: this.adapter.snapshot().get(draft.id)?.signature ?? null,
            deleted: false,
          };
      } finally {
        this.applying.delete(draft.id);
      }
    }
    if (event.snapshot) {
      const ids = new Set(event.drafts.map((draft) => draft.id));
      for (const [id, entry] of Object.entries(this.state.entries)) {
        if (
          entry.environmentId !== environmentId ||
          entry.revision === 0 ||
          ids.has(id) ||
          this.adapter.isPromoting?.(id) ||
          entry.pending
        )
          continue;
        const local = this.adapter.snapshot().get(id);
        if (local?.signature === entry.signature) {
          this.applying.add(id);
          try {
            this.adapter.remove(id);
          } finally {
            this.applying.delete(id);
          }
          entry.deleted = true;
          entry.signature = null;
        }
      }
    }
    await this.persist();
    // Reconnects retry offline edits against their original revisions.
    this.localChanged();
  }

  async restore(environmentId: string, id: string) {
    const restored = await this.adapter.change(environmentId, {
      id,
      operationId: this.adapter.uuid(),
      action: "restore",
    });
    const entry = this.state.entries[id];
    if (entry) {
      entry.deleted = true;
      delete entry.pending;
      entry.revision = restored.revision;
    }
    this.remote.set(id, restored);
    if (this.adapter.snapshot().has(id)) {
      if (entry) entry.deleted = false;
      await this.persist();
      return;
    }
    await this.receive(environmentId, { snapshot: false, drafts: [restored] });
  }

  flush(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.flushPending().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async flushPending() {
    let failed = false;
    for (const queued of this.state.outbox ?? []) {
      try {
        if ("content" in queued.input) await this.adapter.save(queued.environmentId, queued.input);
        else await this.adapter.change(queued.environmentId, queued.input);
        this.state.outbox = this.state.outbox?.filter((item) => item !== queued) ?? [];
        await this.persist();
      } catch {
        failed = true;
        break;
      }
    }
    for (const [id, entry] of Object.entries(this.state.entries)) {
      if (this.disposed || this.applying.has(id) || this.adapter.isPromoting?.(id)) continue;
      try {
        let local = this.adapter.snapshot().get(id);
        if (!entry.pending) {
          if (entry.sentThreadId || (!local && !entry.deleted)) {
            // A brand-new task can be sent before its first debounce. Store it before removing it.
            if (entry.revision === 0 && entry.lastLocal) {
              const content = await this.adapter.prepare(entry.lastLocal);
              entry.pending = {
                input: {
                  id,
                  operationId: `import:${this.state.deviceId}:${id}`,
                  baseRevision: 0,
                  device: this.adapter.device,
                  writer: this.state.deviceId,
                  content,
                },
                signature: entry.lastLocal.signature,
              };
            } else if (entry.revision > 0)
              entry.pending = {
                input: {
                  id,
                  operationId: this.adapter.uuid(),
                  action: entry.sentThreadId ? "sent" : "discard",
                  ...(entry.sentThreadId ? { threadId: entry.sentThreadId } : {}),
                },
                signature: null,
              };
          } else if (local && local.signature !== entry.signature) {
            if (
              entry.deleted &&
              entry.signature === null &&
              this.remote.get(id)?.deletion === "discarded"
            ) {
              await this.restore(entry.environmentId, id);
              local = this.adapter.snapshot().get(id);
              if (!local) continue;
            }
            const content = await this.adapter.prepare(local);
            entry.pending = {
              input: {
                id,
                operationId: this.operationId(id, entry.revision, content),
                baseRevision: entry.revision,
                device: this.adapter.device,
                writer: this.state.deviceId,
                content,
              },
              signature: local.signature,
            };
          }
        }
        const pending = entry.pending;
        if (!pending) continue;
        await this.persist();
        const saved =
          "content" in pending.input
            ? await this.adapter.save(entry.environmentId, pending.input)
            : await this.adapter.change(entry.environmentId, pending.input);
        if (this.state.entries[id] !== entry) continue;
        delete entry.pending;
        if (saved.id !== id) {
          // Materialize the conflict copy before replacing any local content. If typing continued,
          // keep it on the original revision and save that too on the next pass.
          await this.receive(entry.environmentId, { snapshot: false, drafts: [saved] });
          if (this.adapter.snapshot().get(id)?.signature === pending.signature) {
            this.applying.add(id);
            try {
              this.adapter.remove(id);
            } finally {
              this.applying.delete(id);
            }
            const original = this.remote.get(id);
            this.state.entries[id] = {
              environmentId: entry.environmentId,
              revision: original?.revision ?? entry.revision,
              signature: null,
              deleted: true,
            };
            if (original?.deletedAt === null)
              await this.receive(entry.environmentId, { snapshot: false, drafts: [original] });
          }
        } else {
          entry.revision = saved.revision;
          entry.signature = pending.signature;
          entry.deleted = saved.deletedAt !== null;
          const newer = this.remote.get(id);
          if (!newer || newer.revision <= saved.revision) this.remote.set(id, saved);
          if (entry.deleted) delete entry.sentThreadId;
          if (entry.deleted && this.adapter.snapshot().get(id)?.signature === pending.signature) {
            this.applying.add(id);
            try {
              this.adapter.remove(id);
            } finally {
              this.applying.delete(id);
            }
          }
          if (newer && newer.revision > saved.revision)
            await this.receive(entry.environmentId, { snapshot: false, drafts: [newer] });
        }
        await this.persist();
      } catch {
        // Local content and the exact operation stay durable until this server reconnects.
        failed = true;
      }
    }
    // Back off while saves keep failing (offline, or a draft whose project is gone).
    this.failures = failed ? Math.min(this.failures + 1, 6) : 0;
    if (!this.disposed && this.hasPendingWork()) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          void this.flush();
        },
        1_000 * 2 ** this.failures,
      );
    }
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
