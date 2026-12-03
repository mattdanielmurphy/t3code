import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  TaskDraftBridge,
  type TaskDraftSyncState,
  type LocalTaskDraft,
} from "../taskDraftBridge.ts";
import type {
  TaskDraft,
  TaskDraftContent,
  TaskDraftSave,
  TaskDraftChange,
} from "../taskDraftContract.ts";

const content: TaskDraftContent = {
  projectId: "project",
  text: "words",
  attachments: [],
  modelSelection: null,
  runtimeMode: null,
  interactionMode: null,
  workspace: { mode: "local", branch: null, worktreePath: null, startFromOrigin: false },
};
const remote = (text = "words", revision = 1): TaskDraft => ({
  id: "draft",
  revision,
  content: { ...content, text },
  device: "Mac",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  copiedFrom: null,
  deletedAt: null,
  deletion: null,
  clearedByThreadId: null,
  clearedByTitle: null,
  note: null,
});
const local = (text = "words", environmentId = "server"): LocalTaskDraft => ({
  id: "draft",
  environmentId,
  content: { ...content, text },
  signature: text,
});
const bridges: TaskDraftBridge[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.dispose();
  vi.useRealTimers();
});

function setup(state: TaskDraftSyncState = { deviceId: "client", entries: {} }) {
  const locals = new Map<string, LocalTaskDraft>();
  const saved = vi.fn(async (_env: string, input: TaskDraftSave): Promise<TaskDraft> => ({
    ...remote(input.content.text, input.baseRevision + 1),
    id: input.id,
    content: input.content,
  }));
  const changed = vi.fn(async (_env: string, input: TaskDraftChange): Promise<TaskDraft> => ({
    ...remote(),
    id: input.id,
    revision: 2,
    deletedAt: input.action === "restore" ? null : "2026-12-01T00:00:01.000Z",
    deletion: input.action === "restore" ? null : input.action === "sent" ? "sent" : "discarded",
  }));
  const persisted: TaskDraftSyncState[] = [];
  const apply = vi.fn(async (value: TaskDraft, environmentId: string, guard: () => boolean) => {
    if (!guard()) return false;
    locals.set(value.id, { ...local(value.content.text, environmentId), id: value.id });
    return true;
  });
  let sequence = 0;
  const bridge = new TaskDraftBridge(state, {
    device: "iPhone",
    uuid: () => `op-${++sequence}`,
    snapshot: () => locals,
    persist: async (value) => {
      persisted.push(value);
    },
    save: saved,
    change: changed,
    prepare: async (value) => value.content,
    apply,
    remove: (id) => {
      locals.delete(id);
    },
  });
  bridges.push(bridge);
  return { bridge, locals, saved, changed, persisted, state, apply };
}

it("updates a clean open draft, while preserving typing and the old base revision", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  await h.bridge.receive("server", { snapshot: false, drafts: [remote("from Mac", 2)] });
  expect(h.locals.get("draft")?.content.text).toBe("from Mac");
  h.locals.set("draft", local("unsaved typing"));
  h.bridge.localChanged();
  await h.bridge.receive("server", { snapshot: false, drafts: [remote("new Mac words", 3)] });
  expect(h.locals.get("draft")?.content.text).toBe("unsaved typing");
  await h.bridge.flush();
  expect(h.saved.mock.calls[0]?.[1]).toMatchObject({
    baseRevision: 2,
    content: { text: "unsaved typing" },
  });
});

it("debounces typing and imports local drafts idempotently after a lost response", async () => {
  const h = setup();
  h.locals.set("draft", local());
  h.bridge.localChanged();
  await vi.advanceTimersByTimeAsync(500);
  h.locals.set("draft", local("more words"));
  h.bridge.localChanged();
  await vi.advanceTimersByTimeAsync(999);
  expect(h.saved).not.toHaveBeenCalled();
  h.saved.mockRejectedValueOnce(new Error("reply lost"));
  await vi.advanceTimersByTimeAsync(1);
  const request = h.saved.mock.calls[0]?.[1];
  expect(request).toMatchObject({
    operationId: "import:client:draft",
    content: { text: "more words" },
  });
  const restart = setup(h.persisted.at(-1)!);
  restart.locals.set("draft", local("more words"));
  restart.bridge.localChanged();
  await restart.bridge.flush();
  expect(restart.saved.mock.calls[0]?.[1]).toEqual(request);
  await restart.bridge.flush();
  expect(restart.saved).toHaveBeenCalledTimes(1);
});

it("materializes a conflict copy before restoring the server's version", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  h.locals.set("draft", local("offline words"));
  h.bridge.localChanged();
  await h.bridge.receive("server", { snapshot: false, drafts: [remote("Mac words", 2)] });
  h.saved.mockResolvedValueOnce({
    ...remote("offline words"),
    id: "copy",
    copiedFrom: "draft",
    device: "iPhone",
  });
  await h.bridge.flush();
  expect(h.locals.get("copy")?.content.text).toBe("offline words");
  expect(h.locals.get("draft")?.content.text).toBe("Mac words");
});

it("keeps an update received during an in-flight save", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  h.locals.set("draft", local("my words"));
  h.bridge.localChanged();
  h.saved.mockImplementationOnce(async () => {
    await h.bridge.receive("server", { snapshot: false, drafts: [remote("newest words", 3)] });
    return remote("my words", 2);
  });
  await h.bridge.flush();
  expect(h.locals.get("draft")?.content.text).toBe("newest words");
});

it("removes a sent draft on another device only after the send mutation succeeds", async () => {
  const a = setup();
  const b = setup();
  a.locals.set("draft", local());
  a.bridge.localChanged();
  await a.bridge.flush();
  await b.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  a.bridge.markSent("draft", "thread");
  a.locals.delete("draft");
  a.bridge.localChanged();
  a.changed.mockRejectedValueOnce(new Error("thread not created yet"));
  await a.bridge.flush();
  expect(b.locals.has("draft")).toBe(true);
  await a.bridge.flush();
  const sent = await a.changed.mock.results.at(-1)!.value;
  await b.bridge.receive("server", { snapshot: false, drafts: [sent] });
  expect(b.locals.has("draft")).toBe(false);
  expect(a.changed.mock.calls.at(-1)?.[1]).toMatchObject({ action: "sent", threadId: "thread" });
});

it("routes a moved draft to its new server and queues removal from the old server", async () => {
  const h = setup();
  h.locals.set("draft", local());
  h.bridge.localChanged();
  await h.bridge.flush();
  h.locals.set("draft", local("moved", "other-server"));
  h.bridge.localChanged();
  await h.bridge.flush();
  expect(h.changed.mock.calls[0]?.[0]).toBe("server");
  expect(h.saved.mock.calls.at(-1)).toMatchObject([
    "other-server",
    { baseRevision: 0, content: { text: "moved" } },
  ]);
});

it("rechecks local typing after asynchronous attachment downloads", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  let finish = () => {};
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const normalApply = h.apply.getMockImplementation()!;
  h.apply.mockImplementationOnce(async (...args) => {
    await gate;
    return normalApply(...args);
  });
  const receiving = h.bridge.receive("server", {
    snapshot: false,
    drafts: [remote("from Mac", 2)],
  });
  h.locals.set("draft", local("typing while downloading"));
  h.bridge.localChanged();
  finish();
  await receiving;
  expect(h.locals.get("draft")?.content.text).toBe("typing while downloading");
  await h.bridge.flush();
  expect(h.saved.mock.calls[0]?.[1]).toMatchObject({
    baseRevision: 1,
    content: { text: "typing while downloading" },
  });
});

it("uses the same mutation identity for a merged edit in two browser tabs", async () => {
  const a = setup();
  const b = setup();
  for (const h of [a, b]) {
    await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
    h.locals.set("draft", local("same merged edit"));
    h.bridge.localChanged();
    await h.bridge.flush();
  }
  expect(a.saved.mock.calls[0]?.[1].operationId).toBe(b.saved.mock.calls[0]?.[1].operationId);
});
