import * as Schema from "effect/Schema";

/** A small Asana REST client. `fetch` is a parameter so tests never touch the network. */

const API = "https://app.asana.com/api/1.0";
/** An open board is read in pages of 100, at most this many pages. */
const MAX_PAGES = 5;

export const AsanaFailure = Schema.Literals([
  "auth",
  "rate-limited",
  "not-found",
  "http",
  "network",
]);
export type AsanaFailure = typeof AsanaFailure.Type;

export class AsanaApiError extends Schema.TaggedError<AsanaApiError>()("AsanaApiError", {
  kind: AsanaFailure,
  message: Schema.String,
  retryAfterSeconds: Schema.optional(Schema.NullOr(Schema.Number)),
}) {}

export interface AsanaTask {
  readonly gid: string;
  readonly name: string;
  readonly notes: string;
  readonly permalinkUrl: string | null;
  readonly projectGids: readonly string[];
}

export interface AsanaSection {
  readonly gid: string;
  readonly name: string;
}

type Json = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function toTask(raw: Json): AsanaTask {
  const memberships = Array.isArray(raw.memberships) ? (raw.memberships as Json[]) : [];
  return {
    gid: text(raw.gid),
    name: text(raw.name),
    notes: text(raw.notes),
    permalinkUrl: text(raw.permalink_url) || null,
    projectGids: memberships
      .map((membership) => text((membership.project as Json | undefined)?.gid))
      .filter((gid) => gid !== ""),
  };
}

export function makeAsanaClient(token: string, fetchImpl: typeof fetch = fetch) {
  const request = async (
    path: string,
    init?: { method: "POST"; body: unknown } | { method: "POST"; form: FormData },
  ): Promise<Json> => {
    let response: Response;
    try {
      const form = init !== undefined && "form" in init ? init.form : null;
      response = await fetchImpl(`${API}${path}`, {
        method: init?.method ?? "GET",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          // A multipart body sets its own content type with the boundary.
          ...(init && form === null ? { "content-type": "application/json" } : {}),
        },
        ...(form !== null
          ? { body: form }
          : init && "body" in init
            ? { body: JSON.stringify({ data: init.body }) }
            : {}),
      });
    } catch (cause) {
      throw new AsanaApiError({
        kind: "network",
        message: `Could not reach Asana: ${String(cause)}`,
      });
    }
    if (response.status === 401) {
      throw new AsanaApiError({ kind: "auth", message: "Asana rejected the access token." });
    }
    if (response.status === 429) {
      const retry = Number(response.headers.get("retry-after"));
      throw new AsanaApiError({
        kind: "rate-limited",
        message: "Asana is rate limiting this token. Try again shortly.",
        retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? retry : null,
      });
    }
    if (response.status === 404 || response.status === 403) {
      throw new AsanaApiError({
        kind: "not-found",
        message: "Asana could not find that, or this token cannot see it.",
      });
    }
    if (!response.ok) {
      throw new AsanaApiError({ kind: "http", message: `Asana answered ${response.status}.` });
    }
    return (await response.json()) as Json;
  };

  return {
    /** The name of the person the token belongs to. */
    async me(): Promise<string> {
      const body = await request("/users/me?opt_fields=name");
      return text((body.data as Json | undefined)?.name);
    },

    async task(gid: string): Promise<AsanaTask> {
      const body = await request(
        `/tasks/${encodeURIComponent(gid)}?opt_fields=name,notes,permalink_url,memberships.project.gid`,
      );
      return toTask((body.data as Json | undefined) ?? {});
    },

    /** The project's open (not completed) cards. */
    async openTasks(projectGid: string): Promise<AsanaTask[]> {
      const tasks: AsanaTask[] = [];
      let offset: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query: string =
          `/projects/${encodeURIComponent(projectGid)}/tasks?completed_since=now&limit=100` +
          `&opt_fields=name,permalink_url${offset === null ? "" : `&offset=${encodeURIComponent(offset)}`}`;
        const body = await request(query);
        for (const raw of (body.data as Json[] | undefined) ?? []) tasks.push(toTask(raw));
        const next = (body.next_page as Json | null | undefined)?.offset;
        if (typeof next !== "string") break;
        offset = next;
      }
      return tasks;
    },

    async sections(projectGid: string): Promise<AsanaSection[]> {
      const body = await request(
        `/projects/${encodeURIComponent(projectGid)}/sections?opt_fields=name`,
      );
      return ((body.data as Json[] | undefined) ?? []).map((raw) => ({
        gid: text(raw.gid),
        name: text(raw.name),
      }));
    },

    async createTask(input: {
      readonly projectGid: string;
      readonly sectionGid: string | null;
      readonly name: string;
      readonly htmlNotes: string;
    }): Promise<AsanaTask> {
      const body = await request("/tasks?opt_fields=name,notes,permalink_url", {
        method: "POST",
        body: {
          name: input.name,
          html_notes: input.htmlNotes,
          // Asana refuses `memberships` alone (400 "specify one of workspace, parent, projects").
          projects: [input.projectGid],
          ...(input.sectionGid === null
            ? {}
            : { memberships: [{ project: input.projectGid, section: input.sectionGid }] }),
        },
      });
      return toTask((body.data as Json | undefined) ?? {});
    },

    /** Uploads a file onto a card. */
    async attach(input: {
      readonly taskGid: string;
      readonly name: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }): Promise<void> {
      const form = new FormData();
      form.set("parent", input.taskGid);
      form.set(
        "file",
        new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }),
        input.name,
      );
      await request("/attachments", { method: "POST", form });
    },
  };
}

export type AsanaClient = ReturnType<typeof makeAsanaClient>;
