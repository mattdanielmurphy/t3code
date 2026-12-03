import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { TaskDraftBridge, type LocalTaskDraft } from "../taskDraftBridge.ts";
import type {
  TaskDraft,
  TaskDraftContent,
  TaskDraftSave,
  TaskDraftChange,
  TaskDraftEvent,
} from "../taskDraftContract.ts";

const base: TaskDraftContent = {
  projectId: "project",
  text: "",
  attachments: [],
  modelSelection: null,
  runtimeMode: null,
  interactionMode: null,
  workspace: { mode: "local", branch: null, worktreePath: null, startFromOrigin: false },
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// A server with the real conflict rule (taskDraftServer.save), answering after a delay and
// broadcasting every write, as the live subscription does.
function harness() {
  const rows = new Map<string, TaskDraft>();
  const receipts = new Map<string, TaskDraft>();
  const locals = new Map<string, LocalTaskDraft>();
  let bridge!: TaskDraftBridge;
  let copies = 0;
  let writes = 0;
  let queue = Promise.resolve();
  const broadcast = (draft: TaskDraft) => {
    const event: TaskDraftEvent = { snapshot: false, drafts: [draft] };
    setTimeout(() => {
      queue = queue.then(() => bridge.receive("server", event));
    }, 1 + Math.floor(rand() * 40));
  };
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const delay = () =>
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- Fake timers (vi.useFakeTimers) drive this simulated server latency; nothing waits on the real clock.
    new Promise((resolve) => setTimeout(resolve, 5 + Math.floor(rand() * 60)));
  const save = async (_env: string, input: TaskDraftSave) => {
    await delay();
    const receipt = receipts.get(input.operationId);
    if (receipt) return receipt;
    const previous = rows.get(input.id);
    const conflict = previous
      ? previous.deletedAt !== null || previous.revision !== input.baseRevision
      : input.baseRevision !== 0;
    if (conflict) copies++;
    writes++;
    const draft: TaskDraft = {
      id: conflict ? `copy-${copies}` : input.id,
      revision: conflict ? 1 : (previous?.revision ?? 0) + 1,
      content: input.content,
      createdAt: "t",
      updatedAt: "t",
      device: "Mac",
      copiedFrom: conflict ? input.id : null,
      deletedAt: null,
      deletion: null,
      clearedByThreadId: null,
      clearedByTitle: null,
      note: null,
    };
    rows.set(draft.id, draft);
    receipts.set(input.operationId, draft);
    broadcast(draft);
    return draft;
  };
  const change = async (_env: string, input: TaskDraftChange) => {
    await delay();
    const receipt = receipts.get(input.operationId);
    if (receipt) return receipt;
    const previous = rows.get(input.id)!;
    writes++;
    const draft: TaskDraft = {
      ...previous,
      revision: previous.revision + 1,
      deletedAt: input.action === "restore" ? null : (previous.deletedAt ?? "t"),
      deletion: input.action === "restore" ? null : input.action === "sent" ? "sent" : "discarded",
    };
    rows.set(draft.id, draft);
    receipts.set(input.operationId, draft);
    broadcast(draft);
    return draft;
  };
  let op = 0;
  let onStore = () => {};
  bridge = new TaskDraftBridge(
    { deviceId: "mac", entries: {} },
    {
      device: "Mac",
      uuid: () => `op-${++op}`,
      snapshot: () => locals,
      persist: async () => {},
      save,
      change,
      prepare: async (value) => value.content,
      apply: async (value, environmentId, guard) => {
        await Promise.resolve();
        if (!guard()) return false;
        const content = value.content;
        locals.set(value.id, {
          id: value.id,
          environmentId,
          content,
          signature: JSON.stringify(content),
        });
        onStore();
        return true;
      },
      remove: (id) => {
        locals.delete(id);
      },
    },
  );
  const type = (id: string, text: string) => {
    const content = { ...base, text };
    locals.set(id, { id, environmentId: "server", content, signature: JSON.stringify(content) });
  };
  return {
    bridge,
    locals,
    type,
    stats: () => ({ copies, writes, ids: [...locals.keys()] }),
    setOnStore: (fn: () => void) => {
      onStore = fn;
    },
    reseed: (value: number) => {
      seed = value;
    },
  };
}

it("typing next to an already-sent task keeps one draft and debounces saves", async () => {
  const h = harness();
  // An earlier task, already sent. The composer store keeps its redirect forever, so every
  // store change calls markSent for it again.
  h.type("old", "sent long ago");
  h.bridge.localChanged();
  await vi.advanceTimersByTimeAsync(1_500);
  h.locals.delete("old");
  const storeChanged = () => {
    h.bridge.markSent("old", "thread-old");
    h.bridge.localChanged();
  };
  h.setOnStore(storeChanged);
  storeChanged();
  await vi.advanceTimersByTimeAsync(1_500);
  const before = h.stats().writes;

  const words = "Create the first version of Slub Chat for me please";
  for (let i = 1; i <= words.length; i++) {
    h.type("new", words.slice(0, i));
    storeChanged();
    await vi.advanceTimersByTimeAsync(15 + ((i * 37) % 180));
  }
  await vi.advanceTimersByTimeAsync(10_000);

  const stats = h.stats();
  expect(stats.copies).toBe(0);
  expect(stats.ids).toEqual(["new"]);
  // One-second debounce: a few saves for ~2.5 s of typing, not one per keystroke.
  expect(stats.writes - before).toBeLessThan(10);
});
