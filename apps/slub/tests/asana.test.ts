import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import * as ServerSecretStore from "../../server/src/auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../server/src/environment/ServerEnvironment.ts";
import * as Orchestrator from "../../server/src/orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../server/src/orchestration-v2/ProjectionStore.ts";
import type { SlubAsanaError } from "../asanaContract.ts";
import { AsanaApiError, makeAsanaClient, type AsanaClient } from "../asanaApi.ts";
import {
  attachThread,
  depsFromSecrets,
  ensureTables,
  make,
  readLink,
  readLinkRow,
  runAsanaAction,
  saveLink,
  slubAsanaEffect,
  threadCardAction,
} from "../asanaServer.ts";
import {
  autoAttachSkip,
  buildCardNotes,
  cardDescription,
  feedbackCardNotes,
  feedbackCardText,
  pickMatchingCard,
  promptFromCard,
  titleMatchScore,
} from "../asanaCore.ts";
import {
  asanaCardUrl,
  isSlubLink,
  newFromCardLink,
  parseBoardUrl,
  parseCardRef,
  parseSlubLink,
  schemeLink,
  threadOpenLink,
} from "../asanaLinks.ts";

it("reads the project from both board URL forms and rejects other pages", () => {
  expect(parseBoardUrl("https://app.asana.com/0/1209876543210/board")).toEqual({
    projectGid: "1209876543210",
  });
  expect(parseBoardUrl("https://app.asana.com/0/1209876543210/list")).toEqual({
    projectGid: "1209876543210",
  });
  expect(parseBoardUrl("https://app.asana.com/0/1209876543210/1200000000001")).toEqual({
    projectGid: "1209876543210",
  });
  expect(
    parseBoardUrl("https://app.asana.com/1/1111111111/project/1209876543210/board/22222"),
  ).toEqual({ projectGid: "1209876543210" });
  expect(parseBoardUrl("https://app.asana.com/1/1111111111/home")).toBeNull();
  expect(parseBoardUrl("https://example.com/0/1209876543210/board")).toBeNull();
  expect(parseBoardUrl("http://app.asana.com/0/1209876543210/board")).toBeNull();
  expect(parseBoardUrl("not a url")).toBeNull();
});

it("reads the card from every URL form, or a bare gid", () => {
  expect(parseCardRef("https://app.asana.com/0/1209876543210/1200000000001")).toEqual({
    taskGid: "1200000000001",
    projectGid: "1209876543210",
  });
  expect(parseCardRef("https://app.asana.com/0/1209876543210/1200000000001/f")).toEqual({
    taskGid: "1200000000001",
    projectGid: "1209876543210",
  });
  expect(parseCardRef("https://app.asana.com/0/0/1200000000001")).toEqual({
    taskGid: "1200000000001",
    projectGid: null,
  });
  expect(
    parseCardRef("https://app.asana.com/1/111111/project/1209876543210/task/1200000000001"),
  ).toEqual({ taskGid: "1200000000001", projectGid: "1209876543210" });
  expect(parseCardRef("https://app.asana.com/1/111111/task/1200000000001")).toEqual({
    taskGid: "1200000000001",
    projectGid: null,
  });
  expect(parseCardRef(" 1200000000001 ")).toEqual({ taskGid: "1200000000001", projectGid: null });
  expect(parseCardRef("https://app.asana.com/0/1209876543210/board")).toBeNull();
  expect(parseCardRef("hello")).toBeNull();
});

it("routes /t and /new links on the https base and the app schemes", () => {
  const thread = { kind: "thread", environmentId: "env-1", threadId: "mcp:abc" };
  expect(parseSlubLink("https://open.slub.cc/t/env-1/mcp%3Aabc")).toEqual(thread);
  expect(parseSlubLink(schemeLink({ ...thread, kind: "thread" } as never))).toEqual(thread);
  expect(parseSlubLink("t3code://t/env-1/mcp%3Aabc")).toEqual(thread);
  expect(parseSlubLink("https://open.slub.cc/new?card=1200000000001")).toEqual({
    kind: "new",
    taskGid: "1200000000001",
  });
  expect(parseSlubLink("slubcode://new?card=1200000000001")).toEqual({
    kind: "new",
    taskGid: "1200000000001",
  });
  // The base is tweakable.
  expect(parseSlubLink("https://go.example.com/t/e/t", ["https://go.example.com"])).not.toBeNull();
  expect(parseSlubLink("https://go.example.com/t/e/t")).toBeNull();
});

it("refuses links that only look like Slub links", () => {
  expect(parseSlubLink("http://open.slub.cc/t/env-1/th")).toBeNull();
  expect(parseSlubLink("https://evil.example/t/env-1/th")).toBeNull();
  expect(parseSlubLink("https://open.slub.cc/t/env-1")).toBeNull();
  expect(parseSlubLink("https://open.slub.cc/t/env-1/th/extra")).toBeNull();
  expect(parseSlubLink("https://open.slub.cc/new")).toBeNull();
  expect(parseSlubLink("https://open.slub.cc/new?card=abc")).toBeNull();
  expect(parseSlubLink("https://open.slub.cc/new?card=1200000000001&x=1")).not.toBeNull();
  expect(parseSlubLink("t3-thread://v2/env-1/th")).toBeNull();
  expect(isSlubLink("https://open.slub.cc/t/e/t")).toBe(true);
  expect(isSlubLink("https://app.asana.com/0/1/2")).toBe(false);
});

it("builds links that parse back, encoding ids with colons", () => {
  const link = threadOpenLink("https://open.slub.cc/", "env 1", "thread:delegated-task:x/y");
  expect(parseSlubLink(link)).toEqual({
    kind: "thread",
    environmentId: "env 1",
    threadId: "thread:delegated-task:x/y",
  });
  expect(parseSlubLink(newFromCardLink("https://open.slub.cc", "1200000000001"))).toEqual({
    kind: "new",
    taskGid: "1200000000001",
  });
  expect(asanaCardUrl(null, "55555")).toBe("https://app.asana.com/0/0/55555");
});

it("scores identical names 1, a leading phrase high, and unrelated names low", () => {
  expect(titleMatchScore("Add Asana board", "add  asana BOARD!")).toBe(1);
  expect(titleMatchScore("Add Asana board link", "Add Asana board link to thread header")).toBe(
    0.95,
  );
  expect(titleMatchScore("Fix login bug", "Write the quarterly report")).toBeLessThan(0.2);
  expect(titleMatchScore("", "anything")).toBe(0);
});

it("matches a card only when it clearly is the same work", () => {
  const cards = [
    { gid: "1", name: "Quarterly report" },
    { gid: "2", name: "Add Asana board link to thread header" },
    { gid: "3", name: "Add Asana board link" },
  ];
  expect(pickMatchingCard("Add Asana board link", cards)?.gid).toBe("3");
  expect(pickMatchingCard("Add Asana board link to thread header", cards)?.gid).toBe("2");
  // A title that starts two different cards equally is a guess.
  expect(pickMatchingCard("Add Asana board link to thread", cards)).toBeNull();
  expect(pickMatchingCard("Fix the sidebar", cards)).toBeNull();
  // Two different cards equally close is a guess, so nothing matches.
  expect(
    pickMatchingCard("Asana board work today", [
      { gid: "a", name: "Asana board work today now" },
      { gid: "b", name: "Asana board work today soon" },
    ]),
  ).toBeNull();
  // Identical duplicates are still the same work: the first one wins.
  expect(
    pickMatchingCard("Same", [
      { gid: "a", name: "Same" },
      { gid: "b", name: "Same" },
    ])?.gid,
  ).toBe("a");
});

it("writes a two-line description, then the owner thread and its link", () => {
  expect(cardDescription("- First point\n- Second point\n- Third", "Title")).toBe(
    "First point\nSecond point",
  );
  expect(cardDescription(null, " Title ")).toBe("Title");
  expect(cardDescription("x".repeat(300), "T").length).toBeLessThanOrEqual(200);
  expect(
    buildCardNotes({
      description: "Line one\nLine two",
      title: "Fix <b> & co",
      openLink: "https://open.slub.cc/t/e/t",
    }),
  ).toBe(
    '<body>Line one\nLine two\n\n<strong>Fix &lt;b&gt; &amp; co</strong>\n<a href="https://open.slub.cc/t/e/t">▶ Open in Slub Code</a></body>',
  );
  expect(promptFromCard({ name: "Card", notes: "  " })).toBe("Card");
  expect(promptFromCard({ name: "Card", notes: "Notes" })).toBe("Card\n\nNotes");
});

const facts = {
  relationshipToParent: null,
  sideChat: false,
  workflowStep: false,
  delegated: false,
  completedTurns: 3,
  hasRecord: false,
  hasBoard: true,
  hasToken: true,
  enabled: true,
} as const;

it("attaches only top-level threads past three turns that have no record", () => {
  expect(autoAttachSkip(facts)).toBeNull();
  expect(autoAttachSkip({ ...facts, enabled: false })).toBe("off");
  expect(autoAttachSkip({ ...facts, relationshipToParent: "subagent" })).toBe("not-top-level");
  expect(autoAttachSkip({ ...facts, relationshipToParent: "fork" })).toBe("not-top-level");
  expect(autoAttachSkip({ ...facts, sideChat: true })).toBe("not-top-level");
  expect(autoAttachSkip({ ...facts, delegated: true })).toBe("not-top-level");
  expect(autoAttachSkip({ ...facts, workflowStep: true })).toBe("not-top-level");
  expect(autoAttachSkip({ ...facts, completedTurns: 2 })).toBe("too-early");
  expect(autoAttachSkip({ ...facts, hasRecord: true })).toBe("already-decided");
  expect(autoAttachSkip({ ...facts, hasBoard: false })).toBe("no-board");
  expect(autoAttachSkip({ ...facts, hasToken: false })).toBe("no-token");
});

const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });

it("sends the token, pages through open cards and creates a card in a section", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const pages = [
    jsonResponse({
      data: [{ gid: "1", name: "One", permalink_url: "https://app.asana.com/0/9/1" }],
      next_page: { offset: "abc" },
    }),
    jsonResponse({ data: [{ gid: "2", name: "Two" }], next_page: null }),
    jsonResponse({ data: { gid: "3", name: "New", notes: "n", permalink_url: "u" } }),
  ];
  const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), ...(init ? { init } : {}) });
    return pages.shift() as Response;
  });
  const client = makeAsanaClient("secret-token", fetchStub as never);
  const tasks = await client.openTasks("9");
  expect(tasks.map((task) => task.gid)).toEqual(["1", "2"]);
  expect(calls[0]?.url).toContain("/projects/9/tasks?completed_since=now&limit=100");
  expect(calls[1]?.url).toContain("offset=abc");
  const firstHeaders = calls[0]?.init?.headers as Record<string, string> | undefined;
  expect(firstHeaders?.authorization).toBe("Bearer secret-token");
  await client.createTask({
    projectGid: "9",
    sectionGid: "7",
    name: "New",
    htmlNotes: "<body>n</body>",
  });
  expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({
    data: {
      name: "New",
      html_notes: "<body>n</body>",
      projects: ["9"],
      memberships: [{ project: "9", section: "7" }],
    },
  });
});

it("uploads a screenshot onto a card as multipart form data", async () => {
  let seen: RequestInit | undefined;
  const fetchStub = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    seen = init;
    return jsonResponse({ data: { gid: "a1" } });
  });
  const client = makeAsanaClient("secret-token", fetchStub as never);
  await client.attach({
    taskGid: "55",
    name: "shot.png",
    mimeType: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  });
  expect(String(fetchStub.mock.calls[0]?.[0])).toContain("/attachments");
  const headers = seen?.headers as Record<string, string>;
  expect(headers["content-type"]).toBeUndefined();
  const form = seen?.body as FormData;
  expect(form.get("parent")).toBe("55");
  const file = form.get("file") as File;
  expect(file.name).toBe("shot.png");
  expect(file.size).toBe(3);
});

it("turns 401, 429 and network failures into typed errors", async () => {
  const answer = (response: Response | Error) =>
    makeAsanaClient("t", (async () => {
      if (response instanceof Error) throw response;
      return response;
    }) as never).me();
  await expect(answer(new Response("", { status: 401 }))).rejects.toMatchObject({ kind: "auth" });
  await expect(
    answer(new Response("", { status: 429, headers: { "retry-after": "12" } })),
  ).rejects.toMatchObject({ kind: "rate-limited", retryAfterSeconds: 12 });
  await expect(answer(new Response("", { status: 404 }))).rejects.toMatchObject({
    kind: "not-found",
  });
  await expect(answer(new Response("", { status: 500 }))).rejects.toMatchObject({ kind: "http" });
  await expect(answer(new Error("offline"))).rejects.toMatchObject({ kind: "network" });
  await expect(answer(new Response("", { status: 401 }))).rejects.toBeInstanceOf(AsanaApiError);
});

type FakeTask = {
  gid: string;
  name: string;
  notes?: string;
  permalinkUrl?: string;
  projectGids?: string[];
};

/** An Asana stand-in that records what it was asked. */
function fakeAsana(options: {
  readonly open?: ReadonlyArray<FakeTask>;
  readonly sections?: ReadonlyArray<{ gid: string; name: string }>;
  readonly failWith?: AsanaApiError;
}) {
  const created: Array<{ name: string; notes: string; sectionGid: string | null }> = [];
  const createdIn: string[] = [];
  const attached: Array<{ taskGid: string; name: string; mimeType: string; size: number }> = [];
  let calls = 0;
  const maybeFail = async () => {
    calls++;
    if (options.failWith) throw options.failWith;
  };
  const client = {
    me: async () => {
      await maybeFail();
      return "Matt";
    },
    task: async (gid: string) => {
      await maybeFail();
      return {
        gid,
        name: "Existing card",
        notes: "Card notes",
        permalinkUrl: `https://app.asana.com/0/9000/${gid}`,
        projectGids: ["9000"],
      };
    },
    openTasks: async () => {
      await maybeFail();
      return (options.open ?? []).map((task) => ({
        notes: "",
        permalinkUrl: null,
        projectGids: [],
        ...task,
      }));
    },
    sections: async () => {
      await maybeFail();
      return options.sections ?? [];
    },
    createTask: async (input: {
      name: string;
      htmlNotes: string;
      sectionGid: string | null;
      projectGid: string;
    }) => {
      await maybeFail();
      created.push({ name: input.name, notes: input.htmlNotes, sectionGid: input.sectionGid });
      createdIn.push(input.projectGid);
      return {
        gid: "777",
        name: input.name,
        notes: input.htmlNotes,
        permalinkUrl: "https://app.asana.com/0/9000/777",
        projectGids: ["9000"],
      };
    },
    attach: async (input: {
      taskGid: string;
      name: string;
      mimeType: string;
      bytes: Uint8Array;
    }) => {
      await maybeFail();
      attached.push({
        taskGid: input.taskGid,
        name: input.name,
        mimeType: input.mimeType,
        size: input.bytes.byteLength,
      });
    },
  } as unknown as AsanaClient;
  return { client, created, createdIn, attached, calls: () => calls };
}

function fakeSecrets() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    service: {
      get: (name: string) =>
        Effect.sync(() => (store.has(name) ? Option.some(store.get(name)!) : Option.none())),
      set: (name: string, value: Uint8Array) => Effect.sync(() => void store.set(name, value)),
      remove: (name: string) => Effect.sync(() => void store.delete(name)),
    } as unknown as ServerSecretStore.ServerSecretStore["Service"],
  };
}

const sqlLayer = NodeSqliteClient.layer({ filename: ":memory:" });

/** Deps over a fresh in-memory database; the token is stored when `connected`. */
const withDeps = <A, E>(
  options: Parameters<typeof fakeAsana>[0] & { readonly connected?: boolean },
  body: (ctx: {
    deps: ReturnType<typeof depsFromSecrets>;
    asana: ReturnType<typeof fakeAsana>;
    secrets: ReturnType<typeof fakeSecrets>;
  }) => Effect.Effect<A, E, never>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* ensureTables(sql);
    const secrets = fakeSecrets();
    if (options.connected !== false)
      secrets.store.set("slub-asana-access-token", new TextEncoder().encode("tok"));
    const asana = fakeAsana(options);
    const deps = depsFromSecrets(sql, secrets.service, Effect.succeed("env-1"), () => asana.client);
    yield* runAsanaAction(deps, {
      action: "setBoard",
      projectId: "p1",
      url: "https://app.asana.com/0/9000/board",
    });
    return yield* body({ deps, asana, secrets });
  }).pipe(Effect.provide(sqlLayer));

it.effect("keeps the token as a secret, never returns it, and reports who is connected", () =>
  withDeps({ connected: false }, ({ deps, secrets }) =>
    Effect.gen(function* () {
      const before = yield* runAsanaAction(deps, { action: "state" });
      expect(before).toMatchObject({ connected: false, userName: null });
      const after = yield* runAsanaAction(deps, { action: "connect", token: "  abc123  " });
      expect(after).toMatchObject({ connected: true, userName: "Matt", tokenRejected: false });
      expect(JSON.stringify(after)).not.toContain("abc123");
      expect(new TextDecoder().decode(secrets.store.get("slub-asana-access-token"))).toBe("abc123");
      const gone = yield* runAsanaAction(deps, { action: "disconnect" });
      expect(gone).toMatchObject({ connected: false, userName: null });
      expect(secrets.store.size).toBe(0);
    }),
  ),
);

it.effect("remembers a rejected token instead of failing silently", () =>
  withDeps({ failWith: new AsanaApiError({ kind: "auth", message: "no" }) }, ({ deps }) =>
    Effect.gen(function* () {
      const failure = yield* runAsanaAction(deps, { action: "card", taskGid: "55555" }).pipe(
        Effect.flip,
      );
      expect(failure.message).toContain("rejected");
      expect(yield* runAsanaAction(deps, { action: "state" })).toMatchObject({
        connected: true,
        tokenRejected: true,
      });
    }),
  ),
);

it.effect("saves and clears a project's board, and refuses other URLs", () =>
  withDeps({}, ({ deps }) =>
    Effect.gen(function* () {
      expect(yield* runAsanaAction(deps, { action: "state", projectId: "p1" })).toMatchObject({
        boardUrl: "https://app.asana.com/0/9000/board",
      });
      const bad = yield* runAsanaAction(deps, {
        action: "setBoard",
        projectId: "p1",
        url: "https://example.com/x",
      }).pipe(Effect.flip);
      expect(bad.message).toContain("not an Asana project link");
      const cleared = yield* runAsanaAction(deps, { action: "setBoard", projectId: "p1", url: "" });
      expect(cleared.boardUrl).toBeNull();
    }),
  ),
);

it.effect("links by card URL, finds the card's project, and unlink keeps a tombstone", () =>
  withDeps({}, ({ deps }) =>
    Effect.gen(function* () {
      const read = yield* runAsanaAction(deps, { action: "card", taskGid: "55555" });
      expect(read.card).toMatchObject({
        name: "Existing card",
        projectGid: "9000",
        projectId: "p1",
      });
      const linked = yield* runAsanaAction(deps, {
        action: "link",
        threadId: "t1",
        projectId: "p1",
        card: "https://app.asana.com/0/9000/55555",
      });
      expect(linked.link).toMatchObject({
        taskGid: "55555",
        source: "manual",
        name: "Existing card",
      });
      const unlinked = yield* runAsanaAction(deps, { action: "unlink", threadId: "t1" });
      expect(unlinked.link).toBeNull();
      expect((yield* readLinkRow(deps.sql, "t1"))?.state).toBe("unlinked");
      const bad = yield* runAsanaAction(deps, {
        action: "link",
        threadId: "t1",
        card: "nope",
      }).pipe(Effect.flip);
      expect(bad.message).toContain("not an Asana card link");
    }),
  ),
);

it.effect("state reads never call Asana", () =>
  withDeps({}, ({ deps, asana }) =>
    Effect.gen(function* () {
      yield* saveLink(deps.sql, {
        threadId: "t1",
        taskGid: "5",
        projectGid: "9000",
        name: "Card",
        url: "u",
        source: "auto",
      });
      const state = yield* runAsanaAction(deps, {
        action: "state",
        threadId: "t1",
        projectId: "p1",
      });
      expect(state.link?.taskGid).toBe("5");
      expect(asana.calls()).toBe(0);
    }),
  ),
);

const thread = { id: "t1", projectId: "p1", title: "Add Asana board link" };

it.effect("links an existing open card that matches the thread title", () =>
  withDeps(
    {
      open: [
        { gid: "11", name: "Add Asana board link" },
        { gid: "12", name: "Other" },
      ],
    },
    ({ deps, asana }) =>
      Effect.gen(function* () {
        expect(yield* attachThread(deps, thread)).toBe("matched");
        expect(asana.created).toEqual([]);
        expect(yield* readLink(deps.sql, "t1")).toMatchObject({ taskGid: "11", source: "auto" });
      }),
  ),
);

it.effect("creates a card in the In progress section when nothing matches", () =>
  withDeps(
    {
      open: [{ gid: "12", name: "Unrelated" }],
      sections: [
        { gid: "s1", name: "Backlog" },
        { gid: "s2", name: "In Progress" },
      ],
    },
    ({ deps, asana }) =>
      Effect.gen(function* () {
        yield* saveSummary(deps.sql, "t1", "Wires the board.\nAdds a header chip.");
        expect(yield* attachThread(deps, thread)).toBe("created");
        expect(asana.created).toEqual([
          {
            name: "Add Asana board link",
            sectionGid: "s2",
            notes:
              '<body>Wires the board.\nAdds a header chip.\n\n<strong>Add Asana board link</strong>\n<a href="https://open.slub.cc/t/env-1/t1">▶ Open in Slub Code</a></body>',
          },
        ]);
        expect(yield* readLink(deps.sql, "t1")).toMatchObject({ taskGid: "777", source: "auto" });
      }),
  ),
);

it.effect("falls back to the first section and the title when there is no summary", () =>
  withDeps({ sections: [{ gid: "s9", name: "Ideas" }] }, ({ deps, asana }) =>
    Effect.gen(function* () {
      yield* attachThread(deps, thread);
      expect(asana.created[0]).toMatchObject({ sectionGid: "s9" });
      expect(asana.created[0]?.notes.startsWith("<body>Add Asana board link\n\n<strong>")).toBe(
        true,
      );
    }),
  ),
);

it.effect("makes one card per thread and never re-creates after an unlink", () =>
  withDeps({}, ({ deps, asana }) =>
    Effect.gen(function* () {
      expect(yield* attachThread(deps, thread)).toBe("created");
      expect(yield* attachThread(deps, thread)).toBe("already-decided");
      yield* runAsanaAction(deps, { action: "unlink", threadId: "t1" });
      expect(yield* attachThread(deps, thread)).toBe("already-decided");
      expect(asana.created).toHaveLength(1);
    }),
  ),
);

it.effect("gives the claim back when Asana fails, so the next turn tries again", () =>
  withDeps(
    {
      failWith: new AsanaApiError({
        kind: "rate-limited",
        message: "slow down",
        retryAfterSeconds: 5,
      }),
    },
    ({ deps }) =>
      Effect.gen(function* () {
        const error = yield* attachThread(deps, thread).pipe(Effect.flip);
        expect(error.message).toBe("slow down");
        expect(yield* readLinkRow(deps.sql, "t1")).toBeUndefined();
      }),
  ),
);

it.effect("does nothing for a project without a board", () =>
  withDeps({}, ({ deps, asana }) =>
    Effect.gen(function* () {
      expect(yield* attachThread(deps, { ...thread, projectId: "elsewhere" })).toBe("no-board");
      expect(asana.calls()).toBe(0);
    }),
  ),
);

const saveSummary = (sql: SqlClient.SqlClient, threadId: string, text: string) =>
  Effect.gen(function* () {
    yield* sql`
      CREATE TABLE IF NOT EXISTS slub_thread_summaries (
        thread_id TEXT PRIMARY KEY, summary TEXT NOT NULL, through_run_ordinal INTEGER NOT NULL,
        turn_count INTEGER NOT NULL, updated_at TEXT NOT NULL)
    `;
    yield* sql`
      INSERT INTO slub_thread_summaries VALUES (${threadId}, ${text}, 3, 3, '2026-01-01T00:00:00Z')
    `;
  });

const completedRun = (ordinal: number) => ({ id: `run${ordinal}`, ordinal, status: "completed" });

/** The worker over stub stores: one thread, its runs and lineage, and the events to deliver. */
function workerHarness(options: {
  readonly runs: number;
  readonly lineage?: Record<string, unknown>;
  readonly delegatedFrom?: unknown;
  readonly events?: ReadonlyArray<unknown>;
  readonly asana: ReturnType<typeof fakeAsana>;
  readonly onRunsRead?: Effect.Effect<void>;
}) {
  const secrets = fakeSecrets();
  secrets.store.set("slub-asana-access-token", new TextEncoder().encode("tok"));
  const projections = {
    getThreadRecords: () =>
      Effect.gen(function* () {
        if (options.onRunsRead) yield* options.onRunsRead;
        return {
          thread: {
            projectId: "p1",
            title: "Add Asana board link",
            delegatedFrom: options.delegatedFrom ?? null,
            lineage: { parentThreadId: null, relationshipToParent: null, ...options.lineage },
          },
          runs: Array.from({ length: options.runs }, (_, i) => completedRun(i + 1)),
          messages: [],
        };
      }),
  };
  const layer = Layer.mergeAll(
    Layer.succeed(Orchestrator.OrchestratorV2, {
      streamDomainEvents: Stream.fromIterable(options.events ?? []),
    } as never),
    Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
    Layer.succeed(ServerSecretStore.ServerSecretStore, secrets.service as never),
    Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed("env-1"),
    } as never),
  ).pipe(Layer.provideMerge(sqlLayer));
  return layer;
}

const consideredBy = (
  options: Omit<Parameters<typeof workerHarness>[0], "asana"> & { readonly open?: FakeTask[] },
  before?: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError | SlubAsanaError>,
) => {
  const asana = fakeAsana({ open: options.open ?? [] });
  const layer = workerHarness({ ...options, asana });
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // The service reads Asana through the real client, so route it to the fake.
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) =>
      fakeFetch(asana, String(url), init),
    );
    const service = yield* make();
    yield* runAsanaAction(depsFromSecrets(sql, fakeSecrets().service, Effect.succeed("env-1")), {
      action: "setBoard",
      projectId: "p1",
      url: "https://app.asana.com/0/9000/board",
    });
    if (before) yield* before(sql);
    yield* service.consider("t1" as never);
    return asana;
  }).pipe(Effect.provide(layer), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())));
};

/** Answers the REST calls the worker makes from the fake. */
async function fakeFetch(asana: ReturnType<typeof fakeAsana>, url: string, init?: RequestInit) {
  const path = url.replace("https://app.asana.com/api/1.0", "");
  if (path.includes("/tasks?") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)).data;
    const task = await (
      asana.client as never as { createTask: (i: unknown) => Promise<unknown> }
    ).createTask({
      name: body.name,
      htmlNotes: body.html_notes,
      sectionGid: body.memberships?.[0]?.section ?? null,
    });
    return jsonResponse({
      data: { gid: "777", name: body.name, permalink_url: "u", ...(task as object) },
    });
  }
  if (path.includes("/sections"))
    return jsonResponse({ data: await asana.client.sections("9000") });
  if (path.includes("/projects/")) {
    const tasks = await asana.client.openTasks("9000");
    return jsonResponse({
      data: tasks.map((t) => ({ gid: t.gid, name: t.name })),
      next_page: null,
    });
  }
  return jsonResponse({ data: {} });
}

it.effect("the worker creates a card for a top-level thread past three turns", () =>
  Effect.gen(function* () {
    const asana = yield* consideredBy({ runs: 3 });
    expect(asana.created).toHaveLength(1);
  }),
);

it.effect(
  "the worker leaves alone short threads, children, side chats, forks and delegated work",
  () =>
    Effect.gen(function* () {
      for (const options of [
        { runs: 2 },
        { runs: 3, lineage: { relationshipToParent: "subagent" } },
        { runs: 3, lineage: { relationshipToParent: "fork" } },
        { runs: 3, lineage: { sideChat: true } },
        { runs: 3, lineage: { workflowStep: true } },
        { runs: 3, delegatedFrom: { environmentId: "e", threadId: "x" } },
      ]) {
        const asana = yield* consideredBy(options);
        expect(asana.created).toEqual([]);
        expect(asana.calls()).toBe(0);
      }
    }),
);

it.effect("the worker stays off when auto-attach is switched off or the thread was unlinked", () =>
  Effect.gen(function* () {
    const off = yield* consideredBy({ runs: 3 }, (sql) =>
      runAsanaAction(depsFromSecrets(sql, fakeSecrets().service, Effect.succeed("env-1")), {
        action: "settings",
        autoAttach: false,
      }),
    );
    expect(off.created).toEqual([]);
    const unlinked = yield* consideredBy({ runs: 3 }, (sql) => markTombstone(sql));
    expect(unlinked.created).toEqual([]);
  }),
);

const markTombstone = (sql: SqlClient.SqlClient) =>
  runAsanaAction(depsFromSecrets(sql, fakeSecrets().service, Effect.succeed("env-1")), {
    action: "unlink",
    threadId: "t1",
  });

it.effect("the worker acts when a run completes and forgets a deleted thread", () =>
  Effect.gen(function* () {
    const asana = fakeAsana({});
    const done = yield* Deferred.make<void>();
    let reads = 0;
    const layer = workerHarness({
      runs: 3,
      asana,
      events: [
        { type: "run.updated", threadId: "t1", payload: { id: "run3", status: "completed" } },
        { type: "run.updated", threadId: "t1", payload: { id: "run4", status: "running" } },
      ],
      onRunsRead: Effect.suspend(() =>
        ++reads === 1 ? Deferred.succeed(done, undefined) : Effect.void,
      ).pipe(Effect.asVoid),
    });
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) =>
      fakeFetch(asana, String(url), init),
    );
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* make();
      yield* runAsanaAction(depsFromSecrets(sql, fakeSecrets().service, Effect.succeed("env-1")), {
        action: "setBoard",
        projectId: "p1",
        url: "https://app.asana.com/0/9000/board",
      });
      yield* service.start();
      yield* Deferred.await(done);
      // The attach after the first read finishes on its own fiber.
      yield* Effect.promise(() => expect.poll(() => asana.created.length).toBe(1));
    }).pipe(
      Effect.provide(layer),
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())),
    );
    expect(asana.created.length).toBeLessThanOrEqual(1);
  }),
);

it.effect("agent tools link, unlink and read a thread's card, and report when unavailable", () =>
  Effect.gen(function* () {
    const unavailable = yield* threadCardAction({ action: "read", threadId: "t1" }).pipe(
      Effect.flip,
    );
    expect(unavailable.message).toContain("not available");
    const secrets = fakeSecrets();
    secrets.store.set("slub-asana-access-token", new TextEncoder().encode("tok"));
    const asana = fakeAsana({});
    vi.stubGlobal("fetch", async () =>
      jsonResponse({
        data: {
          gid: "55555",
          name: "Existing card",
          notes: "",
          permalink_url: "https://app.asana.com/0/9000/55555",
          memberships: [{ project: { gid: "9000" } }],
        },
      }),
    );
    const layer = Layer.mergeAll(
      Layer.succeed(ServerSecretStore.ServerSecretStore, secrets.service as never),
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed("env-1"),
      } as never),
    ).pipe(Layer.provideMerge(sqlLayer));
    yield* Effect.gen(function* () {
      expect(yield* threadCardAction({ action: "read", threadId: "t1" })).toBeNull();
      const linked = yield* threadCardAction({
        action: "link",
        threadId: "t1",
        projectId: "p1",
        card: "https://app.asana.com/0/9000/55555",
      });
      expect(linked).toEqual({
        taskGid: "55555",
        name: "Existing card",
        url: "https://app.asana.com/0/9000/55555",
      });
      expect(yield* threadCardAction({ action: "read", threadId: "t1" })).toEqual(linked);
      expect(yield* threadCardAction({ action: "unlink", threadId: "t1" })).toBeNull();
      const rpc = yield* slubAsanaEffect({ action: "state", threadId: "t1" });
      expect(rpc.link).toBeNull();
    }).pipe(Effect.provide(layer), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())));
    expect(asana.calls()).toBe(0);
  }),
);

it("names a feedback card from its first line and keeps the rest in the description", () => {
  expect(feedbackCardText("   ")).toBeNull();
  expect(feedbackCardText("Make the send button bigger")).toEqual({
    title: "Make the send button bigger",
    body: "",
  });
  const long = feedbackCardText(`${"word ".repeat(30)}end\nsecond line`);
  expect(long?.title.length).toBeLessThanOrEqual(81);
  expect(long?.title.endsWith("…")).toBe(true);
  expect(long?.body).toContain("second line");
  const notes = feedbackCardNotes({
    body: "a <b> & c",
    context: "Slub Code 1.2",
    threadLink: "https://open.slub.cc/t/e/t",
  });
  expect(notes).toContain("a &lt;b&gt; &amp; c");
  expect(notes).toContain("Slub Code 1.2");
  expect(notes).toContain('href="https://open.slub.cc/t/e/t"');
});

it.effect("files feedback on the Slub Code project's board until another board is chosen", () =>
  withDeps(
    {
      sections: [
        { gid: "s1", name: "Up next" },
        { gid: "s2", name: "Later (ideas)" },
      ],
    },
    ({ deps, asana }) =>
      Effect.gen(function* () {
        const none = yield* runAsanaAction(deps, { action: "feedback", text: "hi" }).pipe(
          Effect.flip,
        );
        expect(none.message).toContain("Pick a board");

        yield* deps.sql`CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, deleted_at TEXT)`;
        yield* deps.sql`INSERT INTO projection_projects VALUES ('p1', 'Slub Code', NULL)`;
        const state = yield* runAsanaAction(deps, { action: "state" });
        expect(state).toMatchObject({
          feedbackBoardUrl: "https://app.asana.com/0/9000/board",
          feedbackBoardIsDefault: true,
        });

        const filed = yield* runAsanaAction(deps, {
          action: "feedback",
          text: "Toolbar icon is too small\nIt is hard to hit.",
          threadId: "t1",
          context: "Slub Code 0.1.13 · desktop",
          image: { name: "shot.png", mimeType: "image/png", base64: btoa("png-bytes") },
        });
        expect(filed.card).toMatchObject({ gid: "777", name: "Toolbar icon is too small" });
        expect(asana.created[0]).toMatchObject({ sectionGid: "s2" });
        expect(asana.createdIn[0]).toBe("9000");
        expect(asana.created[0]?.notes).toContain("It is hard to hit.");
        expect(asana.created[0]?.notes).toContain("desktop");
        expect(asana.attached).toEqual([
          { taskGid: "777", name: "shot.png", mimeType: "image/png", size: 9 },
        ]);

        const bad = yield* runAsanaAction(deps, {
          action: "settings",
          feedbackBoard: "https://example.com",
        }).pipe(Effect.flip);
        expect(bad.message).toContain("not an Asana project link");
        const chosen = yield* runAsanaAction(deps, {
          action: "settings",
          feedbackBoard: "https://app.asana.com/0/4242/board",
        });
        expect(chosen).toMatchObject({
          feedbackBoardUrl: "https://app.asana.com/0/4242/board",
          feedbackBoardIsDefault: false,
        });
        yield* runAsanaAction(deps, { action: "feedback", text: "second" });
        expect(asana.created[1]).toMatchObject({ name: "second" });
        expect(asana.createdIn[1]).toBe("4242");
      }),
  ),
);
