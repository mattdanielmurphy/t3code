import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DesignLibrary from "./DesignLibrary.ts";

const layerTest = DesignLibrary.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const time = (minute: number) => new Date(Date.UTC(2026, 11, 23, 0, minute)).toISOString();
const project = ProjectId.make("project:heron");

const insertThread = Effect.fn("insertThread")(function* (
  id: string,
  options: { readonly archived?: boolean; readonly deleted?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at,
      updated_at, archived_at, deleted_at, payload_json)
    VALUES (${id}, ${project}, ${`Title ${id}`}, 'codex', 'full-access', 'default', ${time(0)},
      ${time(0)}, ${options.archived ? time(1) : null}, ${options.deleted ? time(1) : null}, '{}')`;
});

let ordinal = 0;
const insertTool = Effect.fn("insertTool")(function* (input: {
  readonly id: string;
  readonly threadId: string;
  readonly minute: number;
  readonly toolName?: string;
  readonly status?: string;
  readonly output: unknown;
}) {
  const sql = yield* SqlClient.SqlClient;
  const payload = JSON.stringify({
    toolName: input.toolName ?? "mcp__t3-code__html_render",
    output: input.output,
  });
  yield* sql`INSERT INTO orchestration_v2_projection_turn_items
    (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json, inline_work_output)
    VALUES (${input.id}, ${input.threadId}, ${ordinal++}, 'dynamic_tool',
      ${input.status ?? "completed"}, ${time(input.minute)}, ${payload}, 1)`;
});

const page = (attachmentId: string, title: string) => ({ attachmentId, title, height: 200 });
const preview = (attachmentId: string, title: string) => ({
  structuredContent: { htmlRender: page(attachmentId, title) },
  content: [],
});
const round = (prefix: string, title: string) => {
  const option = (label: string) => ({
    title: label,
    description: label,
    page: page(`${prefix}-${label}`, label),
  });
  return {
    htmlRender: {
      ...page(`${prefix}-X`, "X"),
      designRound: {
        title,
        steps: [
          { key: "a", question: "Which?", revision: "1", X: option("X"), Y: option("Y") },
          { key: "b", question: "And?", revision: "1", X: option("X2"), Y: option("Y2") },
        ],
      },
    },
  };
};

it.layer(layerTest)("DesignLibrary", (it) => {
  it.effect("lists designs across threads, newest first, one card per title in a thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const library = yield* DesignLibrary.DesignLibrary;
      yield* sql`INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES (${project}, 'Heron', '/work/heron', '[]', ${time(0)}, ${time(0)})`;
      yield* insertThread("one");
      yield* insertThread("two");
      yield* insertThread("archived", { archived: true });
      yield* insertThread("deleted", { deleted: true });
      yield* insertTool({ id: "p1", threadId: "one", minute: 1, output: preview("p1", "Chart") });
      yield* insertTool({ id: "p2", threadId: "one", minute: 2, output: preview("p2", "Chart") });
      yield* insertTool({ id: "p3", threadId: "two", minute: 3, output: preview("p3", "Chart") });
      yield* insertTool({
        id: "r1",
        threadId: "two",
        minute: 4,
        toolName: "t3-code.design_round",
        output: round("r1", "Home"),
      });
      yield* insertTool({ id: "gone", threadId: "deleted", minute: 9, output: preview("g", "G") });
      yield* insertTool({ id: "old", threadId: "archived", minute: 9, output: preview("o", "O") });
      yield* insertTool({
        id: "failed",
        threadId: "one",
        minute: 9,
        status: "failed",
        output: preview("f", "F"),
      });
      // Reading a file that mentions the field is not a design.
      yield* insertTool({
        id: "read",
        threadId: "one",
        minute: 9,
        toolName: "Read",
        output: preview("read", "Read"),
      });
      yield* insertTool({
        id: "broken",
        threadId: "one",
        minute: 9,
        output: { htmlRender: { title: 4 } },
      });

      const all = yield* library.list({});
      assert.isFalse(all.truncated);
      assert.deepEqual(
        all.designs.map(({ id, kind, title, questions, thumbnails }) => ({
          id,
          kind,
          title,
          questions,
          thumbnails,
        })),
        [
          {
            id: "r1",
            kind: "round",
            title: "Home",
            questions: 2,
            thumbnails: ["r1-X", "r1-Y"],
          },
          {
            id: "p3",
            kind: "preview",
            title: "Chart",
            questions: 0,
            thumbnails: ["p3"],
          },
          {
            id: "p2",
            kind: "preview",
            title: "Chart",
            questions: 0,
            thumbnails: ["p2"],
          },
        ] as never,
      );
      assert.equal(all.designs[0]!.threadTitle, "Title two");
      assert.equal(all.designs[0]!.projectTitle, "Heron");
      assert.isUndefined(all.designs[0]!.page);

      const one = yield* library.list({ threadId: ThreadId.make("one") });
      assert.deepEqual(
        one.designs.map((design) => design.page?.attachmentId),
        ["p2", "p1"],
      );
      const two = yield* library.list({ threadId: ThreadId.make("two") });
      assert.equal(two.designs[0]!.page?.designRound?.steps.length, 2);
    }),
  );

  it.effect("reads through its index instead of every tool result", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN
        SELECT turn_item_id FROM orchestration_v2_projection_turn_items
        WHERE type = 'dynamic_tool' AND inline_work_output = 1
          AND payload_json LIKE '%htmlRender%'
        ORDER BY updated_at DESC`;
      assert.include(
        plan.map((row) => row.detail).join("\n"),
        "slub_projection_turn_items_design_idx",
      );
    }),
  );
});
