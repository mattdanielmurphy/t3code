import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  TaskDraftBridge,
  type TaskDraftSyncState,
  type LocalTaskDraft,
  withUploadedTaskDraftAttachments,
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

it("rewrites attachment destinations while preserving labels, surrounding text and other references", () => {
  const attachment = {
    type: "file",
    id: "local",
    name: "notes.txt",
    mimeType: "text/plain",
    sizeBytes: 12,
  } as const;
  const link = "[Notes  with spaces](t3-context://v1/file/file_local)";
  const literal = `\n\n\`\`\`md\n${link}\n\`\`\``;
  const otherRefs =
    " [other](t3-context://v1/file/file_missing) [agent](t3-context://v1/thread/thread_local)";
  const draft = {
    ...content,
    text: `Read ${link}${otherRefs}${literal}`,
    attachments: [attachment],
  };
  const synced = withUploadedTaskDraftAttachments(draft, [{ ...attachment, id: "pending-file" }]);

  expect(synced.text).toBe(
    `Read ${link.replace("file_local", "file_pending-file")}${otherRefs}${literal}`,
  );
  expect(draft.text).toBe(`Read ${link}${otherRefs}${literal}`);
  expect(synced.attachments).toEqual([{ ...attachment, id: "pending-file" }]);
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
  const promoting = new Set<string>();
  const apply = vi.fn(async (value: TaskDraft, environmentId: string, guard: () => boolean) => {
    if (!guard()) return false;
    locals.set(value.id, { ...local(value.content.text, environmentId), id: value.id });
    return true;
  });
  let sequence = 0;
  const cleared = vi.fn();
  const remove = vi.fn((id: string) => {
    locals.delete(id);
  });
  const bridge = new TaskDraftBridge(state, {
    device: "iPhone",
    uuid: () => `op-${++sequence}`,
    snapshot: () => locals,
    isPromoting: (id: string) => promoting.has(id),
    persist: async (value) => {
      persisted.push(value);
    },
    save: saved,
    change: changed,
    prepare: async (value) => value.content,
    apply,
    remove,
    cleared,
  });
  bridges.push(bridge);
  return { bridge, locals, saved, changed, persisted, state, apply, cleared, promoting, remove };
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

it("leaves a promoting draft to the web store until it can redirect to its thread", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  h.promoting.add("draft");
  h.locals.delete("draft");
  h.bridge.localChanged();
  await h.bridge.flush();
  expect(h.changed).not.toHaveBeenCalled();

  const sent: TaskDraft = {
    ...remote("words", 2),
    deletedAt: "2026-12-01T00:00:01.000Z",
    deletion: "sent",
  };
  await h.bridge.receive("server", { snapshot: false, drafts: [sent] });
  expect(h.remove).not.toHaveBeenCalled();

  h.promoting.delete("draft");
  h.bridge.markSent("draft", "thread");
  await h.bridge.flush();
  expect(h.changed.mock.calls[0]?.[1]).toMatchObject({ action: "sent", threadId: "thread" });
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

it("queues offline edits against their original revision and uploads them on reconnect", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  h.saved.mockRejectedValue(new Error("offline"));
  h.locals.set("draft", local("first offline edit"));
  h.bridge.localChanged();
  await vi.advanceTimersByTimeAsync(1_000);
  h.locals.set("draft", local("second offline edit"));
  h.bridge.localChanged();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(h.saved.mock.calls.length).toBeGreaterThan(0);
  expect(h.locals.get("draft")?.content.text).toBe("second offline edit");
  h.saved.mockImplementation(async (_env, input) => ({
    ...remote(input.content.text, input.baseRevision + 1),
    id: input.id,
    content: input.content,
  }));
  await vi.advanceTimersByTimeAsync(70_000);
  const uploads = h.saved.mock.calls
    .map((call) => call[1])
    .filter((input) => input.baseRevision > 0);
  // The queued operation keeps its original revision; the later typing follows as its own save.
  expect(uploads.find((input) => input.content.text === "first offline edit")?.baseRevision).toBe(
    1,
  );
  expect(uploads.at(-1)).toMatchObject({
    baseRevision: 2,
    content: { text: "second offline edit" },
  });
  expect(h.state.entries.draft).toMatchObject({ revision: 3, signature: "second offline edit" });
  expect(h.state.entries.draft?.pending).toBeUndefined();
});

it("shows who cleared an open draft and restores it from Undo", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  const discarded: TaskDraft = {
    ...remote("words", 2),
    deletedAt: "2026-12-01T00:00:01.000Z",
    deletion: "discarded",
    clearedByThreadId: "thread",
    clearedByTitle: "Tidy-up agent",
  };
  await h.bridge.receive("server", { snapshot: false, drafts: [discarded] });
  expect(h.locals.has("draft")).toBe(false);
  expect(h.cleared).toHaveBeenCalledTimes(1);
  const [draft, undo] = h.cleared.mock.calls[0]!;
  expect(draft.clearedByTitle).toBe("Tidy-up agent");
  await undo();
  expect(h.changed.mock.calls.at(-1)?.[1]).toMatchObject({ id: "draft", action: "restore" });
  expect(h.locals.get("draft")?.content.text).toBe("words");
});

it("never removes unsaved typing when another device discards the draft", async () => {
  const h = setup();
  await h.bridge.receive("server", { snapshot: true, drafts: [remote()] });
  h.locals.set("draft", local("typing right now"));
  h.bridge.localChanged();
  await h.bridge.receive("server", {
    snapshot: false,
    drafts: [
      { ...remote("words", 2), deletedAt: "2026-12-01T00:00:01.000Z", deletion: "discarded" },
    ],
  });
  expect(h.locals.get("draft")?.content.text).toBe("typing right now");
  expect(h.cleared).not.toHaveBeenCalled();
  await h.bridge.flush();
  expect(h.saved.mock.calls[0]?.[1]).toMatchObject({
    baseRevision: 1,
    content: { text: "typing right now" },
  });
});
