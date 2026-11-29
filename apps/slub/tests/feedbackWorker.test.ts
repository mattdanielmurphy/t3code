// @effect-diagnostics nodeBuiltinImport:off -- Runs the worker against a real in-memory SQLite.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { expect, it } from "vite-plus/test";
import { handleRequest, type FeedbackEnv } from "../feedback/worker";

const SCHEMA = NodeFS.readFileSync(
  NodePath.resolve(import.meta.dirname, "../feedback/schema.sql"),
  "utf8",
);
const INSTALL_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const INSTALL_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function makeEnv(tallies?: string): FeedbackEnv {
  const database = new NodeSqlite.DatabaseSync(":memory:");
  database.exec(SCHEMA);
  return {
    ...(tallies === undefined ? {} : { TALLIES_TOKEN: tallies }),
    DB: {
      prepare: (sql) => ({
        bind: (...values) => ({
          run: async () => database.prepare(sql).run(...values),
          all: async <T>() => ({ results: database.prepare(sql).all(...values) as T[] }),
        }),
      }),
    },
  };
}

const post = (body: unknown, method = "POST") =>
  new Request("https://feedback.slub.cc/vote", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const vote = (installId: string, key = "wordWrap", value: unknown = true) => ({
  kind: "default-vote",
  key,
  value,
  appVersion: "1.2.3",
  installId,
});
const tallies = (env: FeedbackEnv, token = "secret") =>
  handleRequest(
    new Request("https://feedback.slub.cc/tallies", {
      headers: { authorization: `Bearer ${token}` },
    }),
    env,
  );

it("counts one vote per install and setting, and replaces a repeat", async () => {
  const env = makeEnv("secret");
  await handleRequest(post(vote(INSTALL_A)), env, 1000);
  await handleRequest(post(vote(INSTALL_A)), env, 2000);
  await handleRequest(post(vote(INSTALL_B)), env, 3000);
  const body = (await (await tallies(env)).json()) as { tallies: Array<Record<string, unknown>> };
  expect(body.tallies).toEqual([
    { key: "wordWrap", value: true, votes: 2, latest: new Date(3000).toISOString() },
  ]);
});

it("separates values, lists the newest first, and omits a value that was never sent", async () => {
  const env = makeEnv("secret");
  await handleRequest(post(vote(INSTALL_A, "wordWrap", true)), env, 1000);
  await handleRequest(post(vote(INSTALL_B, "wordWrap", false)), env, 2000);
  await handleRequest(post({ ...vote(INSTALL_A, "fontFamily"), value: undefined }), env, 3000);
  const body = (await (await tallies(env)).json()) as { tallies: Array<Record<string, unknown>> };
  expect(body.tallies.map((row) => [row.key, row.value, row.votes])).toEqual([
    ["fontFamily", undefined, 1],
    ["wordWrap", false, 1],
    ["wordWrap", true, 1],
  ]);
});

it("withdraws a vote", async () => {
  const env = makeEnv("secret");
  await handleRequest(post(vote(INSTALL_A)), env);
  const response = await handleRequest(
    post({ kind: "default-vote", key: "wordWrap", installId: INSTALL_A }, "DELETE"),
    env,
  );
  expect(response.status).toBe(200);
  expect(((await (await tallies(env)).json()) as { tallies: unknown[] }).tallies).toEqual([]);
});

it("rejects malformed votes and free-text values", async () => {
  const env = makeEnv("secret");
  const bad = [
    { ...vote(INSTALL_A), kind: "nope" },
    { ...vote(INSTALL_A), key: "has space" },
    { ...vote(INSTALL_A), installId: "short" },
    { ...vote(INSTALL_A), appVersion: "" },
    vote(INSTALL_A, "fontFamily", "x".repeat(200)),
    vote(INSTALL_A, "wordWrap", { nested: ["y".repeat(100)] }),
  ];
  for (const body of bad) expect((await handleRequest(post(body), env)).status).toBe(400);
  const notJson = new Request("https://feedback.slub.cc/vote", { method: "POST", body: "{" });
  expect((await handleRequest(notJson, env)).status).toBe(400);
  expect(((await (await tallies(env)).json()) as { tallies: unknown[] }).tallies).toEqual([]);
});

it("keeps tallies closed without the token", async () => {
  expect((await tallies(makeEnv("secret"), "wrong")).status).toBe(401);
  expect(
    (await handleRequest(new Request("https://feedback.slub.cc/tallies"), makeEnv("secret")))
      .status,
  ).toBe(401);
  expect((await tallies(makeEnv())).status).toBe(503);
});

it("answers browser preflights and unknown paths", async () => {
  const env = makeEnv();
  const preflight = await handleRequest(
    new Request("https://feedback.slub.cc/vote", { method: "OPTIONS" }),
    env,
  );
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
  expect((await handleRequest(new Request("https://feedback.slub.cc/other"), env)).status).toBe(
    404,
  );
});
