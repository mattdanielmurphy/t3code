// Slub feedback backend for feedback.slub.cc: anonymous votes in D1. Pure request handling, so the
// tests run it against a real SQLite; `export default` is the Cloudflare Workers entry.

export interface FeedbackStatement {
  bind(...values: ReadonlyArray<string | number>): {
    run(): Promise<unknown>;
    all<T = Record<string, unknown>>(): Promise<{ readonly results: ReadonlyArray<T> }>;
  };
}

export interface FeedbackEnv {
  readonly DB: { prepare(sql: string): FeedbackStatement };
  /** Bearer token for GET /tallies. Without it the endpoint stays closed. */
  readonly TALLIES_TOKEN?: string;
}

/** `default-vote` today; `poll` is reserved for later, with no client yet. */
const KINDS = new Set(["default-vote", "poll"]);
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
const INSTALL_ID_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
const VERSION_PATTERN = /^[A-Za-z0-9.+_-]{1,32}$/;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_VALUE_BYTES = 2048;
// A setting value that carries free text is not a vote the client should have sent.
const MAX_STRING_IN_VALUE = 64;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

function hasLongString(value: unknown): boolean {
  if (typeof value === "string") return value.length > MAX_STRING_IN_VALUE;
  if (Array.isArray(value)) return value.some(hasLongString);
  if (value !== null && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(hasLongString);
  }
  return false;
}

interface Ballot {
  readonly kind: string;
  readonly key: string;
  readonly installId: string;
  readonly hasValue: boolean;
  readonly valueJson: string;
  readonly appVersion: string;
}

function readBallot(raw: unknown, needsVersion: boolean): Ballot | string {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return "Expected an object.";
  const body = raw as Record<string, unknown>;
  const { kind, key, installId, appVersion, value } = body;
  if (typeof kind !== "string" || !KINDS.has(kind)) return "Unknown kind.";
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) return "Invalid key.";
  if (typeof installId !== "string" || !INSTALL_ID_PATTERN.test(installId))
    return "Invalid installId.";
  if (needsVersion && (typeof appVersion !== "string" || !VERSION_PATTERN.test(appVersion))) {
    return "Invalid appVersion.";
  }
  let valueJson = "";
  if (needsVersion && value !== undefined) {
    valueJson = JSON.stringify(value) ?? "";
    if (valueJson.length === 0 || valueJson.length > MAX_VALUE_BYTES || hasLongString(value)) {
      return "Value too large or free text.";
    }
  }
  return {
    kind,
    key,
    installId,
    hasValue: valueJson.length > 0,
    valueJson,
    appVersion: typeof appVersion === "string" ? appVersion : "",
  };
}

function bearerMatches(header: string | null, token: string): boolean {
  const given = new TextEncoder().encode(header?.replace(/^Bearer /i, "") ?? "");
  const wanted = new TextEncoder().encode(token);
  // Compare every byte of the longer value so timing does not reveal how much matched.
  let difference = given.length ^ wanted.length;
  for (let index = 0; index < Math.max(given.length, wanted.length); index++) {
    difference |= (given[index] ?? 0) ^ (wanted[index] ?? 0);
  }
  return difference === 0;
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new Error("Body too large.");
  return JSON.parse(text);
}

export async function handleRequest(
  request: Request,
  env: FeedbackEnv,
  now: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (url.pathname === "/vote" && (request.method === "POST" || request.method === "DELETE")) {
    let ballot: Ballot | string;
    try {
      ballot = readBallot(await readJsonBody(request), request.method === "POST");
    } catch {
      ballot = "Expected a small JSON body.";
    }
    if (typeof ballot === "string") return json(400, { error: ballot }, CORS);
    if (request.method === "POST") {
      await env.DB.prepare(
        "INSERT INTO votes (kind, key, value_json, install_id, app_version, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kind, key, install_id) DO UPDATE SET value_json = excluded.value_json, app_version = excluded.app_version, created_at = excluded.created_at",
      )
        .bind(ballot.kind, ballot.key, ballot.valueJson, ballot.installId, ballot.appVersion, now)
        .run();
    } else {
      await env.DB.prepare("DELETE FROM votes WHERE kind = ? AND key = ? AND install_id = ?")
        .bind(ballot.kind, ballot.key, ballot.installId)
        .run();
    }
    return json(200, { ok: true }, CORS);
  }

  if (url.pathname === "/tallies" && request.method === "GET") {
    if (env.TALLIES_TOKEN === undefined || env.TALLIES_TOKEN.length === 0) {
      return json(503, { error: "Tallies are not enabled." });
    }
    if (!bearerMatches(request.headers.get("authorization"), env.TALLIES_TOKEN)) {
      return json(401, { error: "Unauthorized." });
    }
    const kind = url.searchParams.get("kind") ?? "default-vote";
    const rows = await env.DB.prepare(
      "SELECT key, value_json, COUNT(*) AS votes, MAX(created_at) AS latest FROM votes WHERE kind = ? GROUP BY key, value_json ORDER BY latest DESC, key",
    )
      .bind(kind)
      .all<{ key: string; value_json: string; votes: number; latest: number }>();
    return json(200, {
      kind,
      tallies: rows.results.map((row) => ({
        key: row.key,
        ...(row.value_json === "" ? {} : { value: JSON.parse(row.value_json) as unknown }),
        votes: row.votes,
        latest: new Date(row.latest).toISOString(),
      })),
    });
  }

  return json(404, { error: "Not found." });
}

export default {
  fetch: (request: Request, env: FeedbackEnv) => handleRequest(request, env),
};
