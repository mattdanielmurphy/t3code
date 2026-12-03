// @effect-diagnostics nodeBuiltinImport:off -- UUIDs and the crash-safe attachment protection manifest are server-only.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Config from "../server/src/config.ts";
import * as Projects from "../server/src/orchestration-v2/ProjectStore.ts";
import * as Threads from "../server/src/orchestration-v2/ThreadManagementService.ts";
import { deletePendingAttachment } from "../server/src/assets/AttachmentUpload.ts";
import { protectDraftAttachments } from "./taskDraftAttachmentProtection.ts";
import {
  DRAFT_RETENTION_MS,
  TaskDraftError,
  TaskDraft,
  type TaskDraftSave,
  type TaskDraftChange,
  type TaskDraftEvent,
} from "./taskDraftContract.ts";

type Actor = { readonly threadId: string; readonly title: string };
type Row = { readonly data: string };
const failed = () => new TaskDraftError({ message: "Could not synchronize task drafts." });
const draftJson = Schema.fromJsonString(TaskDraft);
const decodeDraft = Schema.decodeUnknownEffect(draftJson);
const encodeDraft = Schema.encodeEffect(draftJson);

export const make = Effect.fn("TaskDraftStore.make")(function* (
  options: {
    readonly attachmentsDir?: string;
    readonly release?: (id: string) => Effect.Effect<void>;
    readonly validateProject?: (id: string) => Effect.Effect<void, TaskDraftError>;
    readonly validateThread?: (
      id: string,
      projectId: string,
    ) => Effect.Effect<void, TaskDraftError>;
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const lock = yield* Semaphore.make(1);
  const changes = yield* PubSub.sliding<void>(1);
  yield* sql`CREATE TABLE IF NOT EXISTS slub_task_drafts (id TEXT PRIMARY KEY, data TEXT NOT NULL, deleted_at TEXT)`;
  yield* sql`CREATE TABLE IF NOT EXISTS slub_task_draft_receipts (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL)`;

  const list = Effect.fn("TaskDraftStore.list")(function* () {
    const rows = yield* sql<Row>`SELECT data FROM slub_task_drafts ORDER BY id`;
    return yield* Effect.forEach(rows, (row) => decodeDraft(row.data));
  }, Effect.mapError(failed));
  const read = Effect.fn("TaskDraftStore.read")(function* (id: string) {
    const rows = yield* sql<Row>`SELECT data FROM slub_task_drafts WHERE id = ${id}`;
    return rows[0] ? yield* decodeDraft(rows[0].data) : null;
  }, Effect.mapError(failed));

  const protection = (drafts: ReadonlyArray<TaskDraft>) => {
    const references: Record<string, number> = {};
    for (const draft of drafts) {
      const expires =
        draft.deletedAt === null
          ? Number.MAX_SAFE_INTEGER
          : Date.parse(draft.deletedAt) + DRAFT_RETENTION_MS;
      for (const attachment of draft.content.attachments)
        references[attachment.id] = Math.max(references[attachment.id] ?? 0, expires);
    }
    return references;
  };
  const protect = (drafts: ReadonlyArray<TaskDraft>) =>
    Effect.try({
      try: () => {
        if (options.attachmentsDir)
          protectDraftAttachments(options.attachmentsDir, protection(drafts));
      },
      catch: failed,
    });
  yield* protect(yield* list());

  const mutate = <A>(operation: Effect.Effect<A, TaskDraftError>) => lock.withPermits(1)(operation);
  const write = Effect.fn("TaskDraftStore.write")(function* (
    draft: TaskDraft,
    operationId: string,
  ) {
    const before = yield* list();
    // Protect new references before committing. A crash can retain an extra file, never lose one.
    yield* protect([...before, draft]);
    const serialized = yield* encodeDraft(draft);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`INSERT INTO slub_task_drafts (id, data, deleted_at) VALUES (${draft.id}, ${serialized}, ${draft.deletedAt}) ON CONFLICT(id) DO UPDATE SET data = excluded.data, deleted_at = excluded.deleted_at`;
        yield* sql`INSERT INTO slub_task_draft_receipts (id, data, created_at) VALUES (${operationId}, ${serialized}, ${draft.updatedAt})`;
      }),
    );
    const after = before.filter((item) => item.id !== draft.id).concat(draft);
    yield* protect(after);
    yield* PubSub.publish(changes, undefined);
    const retained = protection(after);
    for (const id of Object.keys(protection(before))) {
      if (!retained[id]) yield* options.release?.(id) ?? Effect.void;
    }
    return draft;
  }, Effect.mapError(failed));
  const receipt = (id: string) =>
    sql<Row>`SELECT data FROM slub_task_draft_receipts WHERE id = ${id}`.pipe(
      Effect.flatMap((rows) => (rows[0] ? decodeDraft(rows[0].data) : Effect.succeed(null))),
      Effect.mapError(failed),
    );

  const save = Effect.fn("TaskDraftStore.save")((input: TaskDraftSave) =>
    mutate(
      Effect.gen(function* () {
        const previousReceipt = yield* receipt(input.operationId);
        if (previousReceipt) return previousReceipt;
        yield* options.validateProject?.(input.content.projectId) ?? Effect.void;
        const previous = yield* read(input.id);
        // A stale base revision only forks when someone else wrote in between. The same install
        // racing itself (a late echo, an overlapping flush, a second window) just moves forward.
        const sameWriter =
          previous !== null &&
          previous.deletedAt === null &&
          input.writer !== undefined &&
          previous.writer === input.writer;
        const conflict = previous
          ? previous.deletedAt !== null || (previous.revision !== input.baseRevision && !sameWriter)
          : input.baseRevision !== 0;
        const now = DateTime.formatIso(yield* DateTime.now);
        const draft: TaskDraft = {
          id: conflict ? NodeCrypto.randomUUID() : input.id,
          revision: conflict ? 1 : (previous?.revision ?? 0) + 1,
          content: input.content,
          createdAt: conflict ? now : (previous?.createdAt ?? now),
          updatedAt: now,
          device: input.device.slice(0, 100),
          copiedFrom: conflict ? input.id : (previous?.copiedFrom ?? null),
          ...(input.writer !== undefined ? { writer: input.writer } : {}),
          deletedAt: null,
          deletion: null,
          clearedByThreadId: null,
          clearedByTitle: null,
          note: null,
        };
        return yield* write(draft, input.operationId);
      }),
    ),
  );

  const change = Effect.fn("TaskDraftStore.change")((input: TaskDraftChange, actor?: Actor) =>
    mutate(
      Effect.gen(function* () {
        const previousReceipt = yield* receipt(input.operationId);
        if (previousReceipt) return previousReceipt;
        const draft = yield* read(input.id);
        const nowMs = yield* Clock.currentTimeMillis;
        if (!draft) return yield* new TaskDraftError({ message: "Draft no longer exists." });
        if (
          input.action === "restore" &&
          (draft.deletion === "sent" ||
            (draft.deletedAt !== null && nowMs - Date.parse(draft.deletedAt) >= DRAFT_RETENTION_MS))
        )
          return yield* new TaskDraftError({ message: "This draft can no longer be restored." });
        if (input.action === "sent") {
          if (!input.threadId)
            return yield* new TaskDraftError({
              message: "The draft needs an existing thread before it can be sent.",
            });
          yield* options.validateThread?.(input.threadId, draft.content.projectId) ?? Effect.void;
        }
        const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        return yield* write(
          {
            ...draft,
            revision: draft.revision + 1,
            updatedAt: now,
            deletedAt: input.action === "restore" ? null : (draft.deletedAt ?? now),
            deletion:
              input.action === "restore" ? null : input.action === "sent" ? "sent" : "discarded",
            clearedByThreadId: input.action === "restore" ? null : (actor?.threadId ?? null),
            clearedByTitle: input.action === "restore" ? null : (actor?.title ?? null),
            note: input.note ?? null,
          },
          input.operationId,
        );
      }),
    ),
  );

  const purge = Effect.fn("TaskDraftStore.purge")(() =>
    mutate(
      Effect.gen(function* () {
        const cutoff = DateTime.formatIso(
          DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - DRAFT_RETENTION_MS),
        );
        const before = yield* list();
        const expired = new Map(
          before
            .filter((draft) => draft.deletedAt !== null && draft.deletedAt <= cutoff)
            .map((draft) => [draft.id, draft]),
        );
        const imports = yield* sql<{
          readonly id: string;
          readonly data: string;
        }>`SELECT id, data FROM slub_task_draft_receipts WHERE id LIKE 'import:%'`.pipe(
          Effect.mapError(failed),
        );
        for (const receipt of imports) {
          const original = yield* decodeDraft(receipt.data).pipe(Effect.mapError(failed));
          const draft = expired.get(original.id);
          if (!draft) continue;
          // Keep only an import receipt after permanent deletion so an old installation cannot
          // import the same discarded draft again. No draft text, filenames, or options survive.
          const retired: TaskDraft = {
            ...draft,
            clearedByTitle: null,
            clearedByThreadId: null,
            note: null,
            content: {
              projectId: draft.content.projectId,
              text: "",
              attachments: [],
              modelSelection: null,
              runtimeMode: null,
              interactionMode: null,
              workspace: {
                mode: "local",
                branch: null,
                worktreePath: null,
                startFromOrigin: false,
              },
            },
          };
          const serialized = yield* encodeDraft(retired).pipe(Effect.mapError(failed));
          yield* sql`UPDATE slub_task_draft_receipts SET data = ${serialized} WHERE id = ${receipt.id}`.pipe(
            Effect.mapError(failed),
          );
        }
        yield* sql`DELETE FROM slub_task_drafts WHERE deleted_at IS NOT NULL AND deleted_at <= ${cutoff}`.pipe(
          Effect.mapError(failed),
        );
        yield* sql`DELETE FROM slub_task_draft_receipts WHERE created_at <= ${cutoff} AND id NOT LIKE 'import:%'`.pipe(
          Effect.mapError(failed),
        );
        const after = yield* list();
        yield* protect(after);
        const retained = protection(after);
        for (const id of Object.keys(protection(before)))
          if (!retained[id]) yield* options.release?.(id) ?? Effect.void;
        return before.length - after.length;
      }),
    ),
  );

  const subscribe = (): Stream.Stream<TaskDraftEvent, TaskDraftError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        const revisions = new Map<string, number>();
        let snapshot = true;
        return Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(subscription)).pipe(
          Stream.mapEffect(() =>
            list().pipe(
              Effect.map((drafts) => {
                const changed = drafts.filter(
                  (draft) => revisions.get(draft.id) !== draft.revision,
                );
                for (const draft of drafts) revisions.set(draft.id, draft.revision);
                const event = { snapshot, drafts: snapshot ? drafts : changed };
                snapshot = false;
                return event;
              }),
            ),
          ),
        );
      }),
    );
  return { list, read, save, change, purge, subscribe };
});

export class TaskDraftStore extends Context.Service<
  TaskDraftStore,
  Effect.Success<ReturnType<typeof make>>
>()("@slub/desktop/taskDraftServer/TaskDraftStore") {}

export const layer = Layer.effect(
  TaskDraftStore,
  Effect.gen(function* () {
    const config = yield* Config.ServerConfig;
    const projects = yield* Projects.ProjectStoreV2;
    const threads = yield* Threads.ThreadManagementService;
    const fs = yield* FileSystem.FileSystem;
    const store = yield* make({
      attachmentsDir: config.attachmentsDir,
      release: (id) =>
        deletePendingAttachment(id).pipe(
          Effect.provideService(Config.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.ignore,
        ),
      validateProject: (id) =>
        projects.get(ProjectId.make(id)).pipe(
          Effect.flatMap((project) =>
            Option.isSome(project) && project.value.deletedAt === null
              ? Effect.void
              : Effect.fail(
                  new TaskDraftError({ message: "The project does not belong to this server." }),
                ),
          ),
          Effect.mapError(failed),
        ),
      validateThread: (id, projectId) =>
        threads.getThreadShell(ThreadId.make(id)).pipe(
          Effect.flatMap((thread) =>
            thread?.projectId === projectId
              ? Effect.void
              : Effect.fail(
                  new TaskDraftError({ message: "The thread belongs to another project." }),
                ),
          ),
          Effect.mapError(failed),
        ),
    });
    yield* store.purge();
    yield* Effect.forkScoped(
      Effect.forever(store.purge().pipe(Effect.ignore, Effect.andThen(Effect.sleep("1 hour")))),
    );
    return store;
  }),
);
