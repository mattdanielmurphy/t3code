import {
  IsoDateTime,
  ListDesignsError,
  ProjectId,
  ThreadId,
  TurnItemId,
  type DesignSummary,
  type ListDesignsInput,
  type ListDesignsResult,
} from "@t3tools/contracts";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

/** The design rounds and previews agents published, across threads. */
export class DesignLibrary extends Context.Service<
  DesignLibrary,
  {
    /** Newest first, without deleted or archived threads. */
    readonly list: (input: ListDesignsInput) => Effect.Effect<ListDesignsResult, ListDesignsError>;
  }
>()("t3/orchestration-v2/DesignLibrary") {}

const MAX_ROWS = 1_000;

const DesignRow = Schema.Struct({
  id: TurnItemId,
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  projectTitle: Schema.String,
  updatedAt: IsoDateTime,
  toolName: Schema.NullOr(Schema.String),
  output: Schema.NullOr(Schema.fromJsonString(Schema.Unknown)),
});

/** @public */
export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Not a numbered migration, so it cannot collide with upstream's. The query below must repeat
  // this WHERE for SQLite to use the index.
  yield* sql`
    CREATE INDEX IF NOT EXISTS slub_projection_turn_items_design_idx
      ON orchestration_v2_projection_turn_items(updated_at DESC)
      WHERE type = 'dynamic_tool' AND inline_work_output = 1
        AND payload_json LIKE '%htmlRender%'
  `;

  const rows = SqlSchema.findAll({
    Request: Schema.Struct({ threadId: Schema.NullOr(ThreadId) }),
    Result: DesignRow,
    execute: ({ threadId }) => sql`
      SELECT
        item.turn_item_id AS id,
        item.thread_id AS "threadId",
        threads.title AS "threadTitle",
        threads.project_id AS "projectId",
        projects.title AS "projectTitle",
        item.updated_at AS "updatedAt",
        json_extract(item.payload_json, '$.toolName') AS "toolName",
        json_quote(json_extract(item.payload_json, '$.output')) AS output
      FROM orchestration_v2_projection_turn_items AS item
      INNER JOIN orchestration_v2_projection_threads AS threads
        ON threads.thread_id = item.thread_id
      INNER JOIN projection_projects AS projects
        ON projects.project_id = threads.project_id
      WHERE item.type = 'dynamic_tool' AND item.inline_work_output = 1
        AND item.payload_json LIKE '%htmlRender%'
        AND item.status = 'completed'
        AND (
          json_extract(item.payload_json, '$.toolName') LIKE '%html_render'
          OR json_extract(item.payload_json, '$.toolName') LIKE '%design_round'
          OR json_extract(item.payload_json, '$.toolName') = 'execute'
        )
        AND threads.deleted_at IS NULL
        AND threads.archived_at IS NULL
        AND projects.deleted_at IS NULL
        ${threadId === null ? sql`` : sql`AND item.thread_id = ${threadId}`}
      ORDER BY item.updated_at DESC, item.turn_item_id DESC
      LIMIT ${MAX_ROWS}
    `,
  });

  const list: DesignLibrary["Service"]["list"] = Effect.fn("DesignLibrary.list")(
    function* (input) {
      const threadId = input.threadId ?? null;
      const found = yield* rows({ threadId });
      const designs = new Map<string, DesignSummary>();
      for (const row of found) {
        const page = htmlRenderFromToolItem({ toolName: row.toolName, output: row.output });
        if (page === undefined) continue;
        const round = page.designRound;
        const title = round?.title ?? page.title;
        const kind = round === undefined ? "preview" : "round";
        // A thread's own view keeps every preview, as its conversation does.
        const key =
          kind === "preview" && threadId !== null
            ? row.id
            : JSON.stringify([row.threadId, kind, title]);
        if (designs.has(key)) continue;
        const first = round?.steps[0];
        const { heights, ...rest } = page;
        designs.set(key, {
          id: row.id,
          threadId: row.threadId,
          threadTitle: row.threadTitle,
          projectId: row.projectId,
          projectTitle: row.projectTitle,
          title,
          kind,
          updatedAt: row.updatedAt,
          attachmentId: page.attachmentId,
          thumbnails:
            first === undefined
              ? [page.attachmentId]
              : [first.X.page.attachmentId, first.Y.page.attachmentId],
          questions: round?.steps.length ?? 0,
          ...(threadId === null
            ? {}
            : { page: heights === undefined ? rest : { ...rest, heights } }),
        });
      }
      return { designs: [...designs.values()], truncated: found.length === MAX_ROWS };
    },
    Effect.mapError((cause) => new ListDesignsError({ message: "Failed to list designs", cause })),
  );

  return DesignLibrary.of({ list });
});

export const layer = Layer.effect(DesignLibrary, make);
