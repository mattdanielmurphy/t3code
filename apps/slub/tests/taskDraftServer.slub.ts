// @effect-diagnostics nodeBuiltinImport:off -- Isolated filesystem fixtures read the draft attachment manifest.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { AuthEnvironmentMaintainScope } from "@t3tools/contracts";
import { CLIENT_GUARDED_RPC_SCOPES } from "../../../packages/contracts/src/clientRpcPermissions.ts";
import { requiredScopeForRpcMethod } from "../../server/src/auth/RpcAuthorization.ts";
import { make } from "../taskDraftServer.ts";
import { draftAttachmentProtected } from "../taskDraftAttachmentProtection.ts";
import { DRAFT_RETENTION_MS, type TaskDraftContent } from "../taskDraftContract.ts";
import type { TaskDraftEvent } from "../taskDraftContract.ts";

export const content: TaskDraftContent = {
  projectId: "project",
  text: "words",
  attachments: [],
  modelSelection: null,
  runtimeMode: null,
  interactionMode: null,
  workspace: { mode: "local", branch: null, worktreePath: null, startFromOrigin: false },
};
const layer = NodeSqliteClient.layer({ filename: ":memory:" });

it.effect("buffers concurrent changes and emits only changed drafts after the snapshot", () =>
  Effect.gen(function* () {
    const store = yield* make();
    const seenSnapshot = yield* Deferred.make<void>();
    const releaseSnapshot = yield* Deferred.make<void>();
    const seenChanges = yield* Deferred.make<void>();
    const events: TaskDraftEvent[] = [];
    const watcher = yield* Effect.forkScoped(
      store.subscribe().pipe(
        Stream.take(3),
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            events.push(event);
            if (event.snapshot) {
              yield* Deferred.succeed(seenSnapshot, undefined);
              yield* Deferred.await(releaseSnapshot);
            } else if (events.length === 2) yield* Deferred.succeed(seenChanges, undefined);
          }),
        ),
      ),
    );
    yield* Deferred.await(seenSnapshot);
    yield* store.save({ id: "a", operationId: "a1", device: "Mac", baseRevision: 0, content });
    yield* store.save({ id: "b", operationId: "b1", device: "Mac", baseRevision: 0, content });
    yield* Deferred.succeed(releaseSnapshot, undefined);
    yield* Deferred.await(seenChanges);
    yield* store.save({
      id: "a",
      operationId: "a2",
      device: "Mac",
      baseRevision: 1,
      content: { ...content, text: "changed" },
    });
    yield* Fiber.join(watcher);
    expect(events[0]).toEqual({ snapshot: true, drafts: [] });
    expect(events[1]?.drafts.map((draft) => draft.id)).toEqual(["a", "b"]);
    expect(events[2]?.drafts.map((draft) => draft.id)).toEqual(["a"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("keeps stale revisions as a device-labelled copy and retries idempotently", () =>
  Effect.gen(function* () {
    const store = yield* make();
    const first = yield* store.save({
      id: "a",
      operationId: "initial",
      baseRevision: 0,
      device: "Mac",
      content,
    });
    yield* store.save({
      id: "a",
      operationId: "edit",
      baseRevision: first.revision,
      device: "Mac",
      content: { ...content, text: "new words" },
    });
    const input = {
      id: "a",
      operationId: "offline",
      baseRevision: first.revision,
      device: "iPhone",
      content: { ...content, text: "offline words" },
    };
    const copy = yield* store.save(input);
    expect(copy.id).not.toBe("a");
    expect(copy.copiedFrom).toBe("a");
    expect(copy.device).toBe("iPhone");
    expect(yield* store.save(input)).toEqual(copy);
    expect((yield* store.read("a"))?.content.text).toBe("new words");
    expect(yield* store.list()).toHaveLength(2);
  }).pipe(Effect.provide(layer)),
);

it.effect("lets one install move past its own stale revision without a copy", () =>
  Effect.gen(function* () {
    const store = yield* make();
    const first = yield* store.save({
      id: "a",
      operationId: "w1",
      baseRevision: 0,
      device: "Mac",
      writer: "install-1",
      content,
    });
    yield* store.save({
      id: "a",
      operationId: "w2",
      baseRevision: first.revision,
      device: "Mac",
      writer: "install-1",
      content: { ...content, text: "Create the first" },
    });
    // The same install, still on the first revision: a race with itself, not a conflict.
    const late = yield* store.save({
      id: "a",
      operationId: "w3",
      baseRevision: first.revision,
      device: "Mac",
      writer: "install-1",
      content: { ...content, text: "Create the first versio" },
    });
    expect(late.id).toBe("a");
    expect(late.revision).toBe(3);
    expect(yield* store.list()).toHaveLength(1);
    // Another install on a stale revision still gets its own copy.
    const other = yield* store.save({
      id: "a",
      operationId: "w4",
      baseRevision: first.revision,
      device: "iPhone",
      writer: "install-2",
      content: { ...content, text: "phone words" },
    });
    expect(other.id).not.toBe("a");
    expect(other.copiedFrom).toBe("a");
  }).pipe(Effect.provide(layer)),
);

it.effect("soft deletes, restores for seven days, and preserves late edits as a copy", () =>
  Effect.gen(function* () {
    const store = yield* make();
    yield* store.save({ id: "a", operationId: "initial", baseRevision: 0, device: "Mac", content });
    const deleted = yield* store.change(
      { id: "a", operationId: "discard", action: "discard", note: "done" },
      { threadId: "thread", title: "Cleanup" },
    );
    expect(deleted.clearedByTitle).toBe("Cleanup");
    expect(deleted.note).toBe("done");
    const copy = yield* store.save({
      id: "a",
      operationId: "late",
      baseRevision: 1,
      device: "iPhone",
      content,
    });
    expect(copy.id).not.toBe("a");
    expect(
      (yield* store.change({ id: "a", operationId: "undo", action: "restore" })).deletedAt,
    ).toBeNull();
    yield* store.change({ id: "a", operationId: "discard-again", action: "discard" });
    yield* TestClock.adjust(DRAFT_RETENTION_MS);
    expect(yield* store.purge()).toBe(1);
    expect(yield* store.read("a")).toBeNull();
    expect(yield* store.read(copy.id)).not.toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses send until the thread exists, then prevents restore", () =>
  Effect.gen(function* () {
    let exists = false;
    const { TaskDraftError } = yield* Effect.promise(() => import("../taskDraftContract.ts"));
    const store = yield* make({
      validateThread: () =>
        exists ? Effect.void : Effect.fail(new TaskDraftError({ message: "missing" })),
    });
    yield* store.save({ id: "a", operationId: "initial", baseRevision: 0, device: "Mac", content });
    expect(
      (yield* store
        .change({ id: "a", operationId: "sent", action: "sent", threadId: "thread" })
        .pipe(Effect.result))._tag,
    ).toBe("Failure");
    exists = true;
    expect(
      (yield* store.change({ id: "a", operationId: "sent", action: "sent", threadId: "thread" }))
        .deletion,
    ).toBe("sent");
    expect(
      (yield* store.change({ id: "a", operationId: "undo", action: "restore" }).pipe(Effect.result))
        ._tag,
    ).toBe("Failure");
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps an empty import receipt after purge instead of reimporting a deleted draft", () =>
  Effect.gen(function* () {
    const store = yield* make();
    const input = {
      id: "a",
      operationId: "import:device:a",
      baseRevision: 0,
      device: "Mac",
      content,
    };
    yield* store.save(input);
    yield* store.change({ id: "a", operationId: "discard", action: "discard" });
    yield* TestClock.adjust(DRAFT_RETENTION_MS);
    yield* store.purge();
    const replay = yield* store.save(input);
    expect(replay.deletedAt).not.toBeNull();
    expect(replay.content.text).toBe("");
    expect(yield* store.list()).toHaveLength(0);
  }).pipe(Effect.provide(layer)),
);

it.effect("protects live and restorable attachments, then releases them on permanent delete", () =>
  Effect.gen(function* () {
    const root = new URL("../tmp/", import.meta.url).pathname;
    NodeFS.mkdirSync(root, { recursive: true });
    const attachmentsDir = NodeFS.mkdtempSync(NodePath.join(root, "draft-store-"));
    const released: string[] = [];
    const store = yield* make({
      attachmentsDir,
      release: (id) => Effect.sync(() => void released.push(id)),
    });
    const kept = "pending-00000000-0000-4000-8000-000000000011";
    const dropped = "pending-00000000-0000-4000-8000-000000000012";
    const image = (id: string) => ({
      type: "image" as const,
      id,
      name: `${id}.png`,
      mimeType: "image/png",
      sizeBytes: 5,
    });
    yield* store.save({
      id: "a",
      operationId: "initial",
      baseRevision: 0,
      device: "Mac",
      content: { ...content, attachments: [image(kept), image(dropped)] },
    });
    expect(draftAttachmentProtected(attachmentsDir, kept)).toBe(true);
    expect(draftAttachmentProtected(attachmentsDir, dropped)).toBe(true);
    // Removing an attachment from a live draft frees only that one.
    yield* store.save({
      id: "a",
      operationId: "edit",
      baseRevision: 1,
      device: "Mac",
      content: { ...content, attachments: [image(kept)] },
    });
    expect(released).toEqual([dropped]);
    expect(draftAttachmentProtected(attachmentsDir, dropped)).toBe(false);
    // A discarded draft stays restorable, so its files stay put for the whole week.
    yield* store.change({ id: "a", operationId: "discard", action: "discard" });
    yield* TestClock.adjust(DRAFT_RETENTION_MS - 1000);
    yield* store.purge();
    expect(released).toEqual([dropped]);
    expect(draftAttachmentProtected(attachmentsDir, kept, yield* Clock.currentTimeMillis)).toBe(
      true,
    );
    yield* TestClock.adjust(2000);
    yield* store.purge();
    expect(released).toEqual([dropped, kept]);
    expect(draftAttachmentProtected(attachmentsDir, kept, yield* Clock.currentTimeMillis)).toBe(
      false,
    );
  }).pipe(Effect.provide(layer)),
);

it("keeps draft RPCs behind maintenance scope, which guest links never hold", () => {
  // The overlay adds these methods to upstream's tables, which the type checker sees unmodified.
  const methods = [
    "server.slubTaskDraftSubscribe",
    "server.slubTaskDraftSave",
    "server.slubTaskDraftChange",
  ];
  const guarded: Record<string, string> = CLIENT_GUARDED_RPC_SCOPES;
  for (const method of methods) {
    expect(requiredScopeForRpcMethod(method)).toBe(AuthEnvironmentMaintainScope);
    expect(guarded[method]).toBe(AuthEnvironmentMaintainScope);
  }
});
