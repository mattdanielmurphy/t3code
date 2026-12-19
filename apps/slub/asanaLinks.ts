/**
 * Asana and Slub link parsing. Pure and dependency-free: the desktop shell, the web app and the
 * server all import it.
 */

/** The default home of the page that turns a shared link into a `slubcode://` link. */
export const DEFAULT_LINK_BASE = "https://open.slub.cc";
/** Hosts of thread links Slub handed out before open.slub.cc; they still open the thread. */
const LEGACY_THREAD_ORIGINS = ["https://app.t3.codes", "https://code.slub.cc"];

/** The desktop URL scheme the bounce page hands links to (registered in the packaged app). */
export const SLUB_SCHEME = "slubcode";

const GID = /^\d{4,}$/;
const ASANA_HOSTS = new Set(["app.asana.com"]);
const VIEW_WORDS = new Set([
  "board",
  "list",
  "overview",
  "timeline",
  "calendar",
  "dashboard",
  "messages",
  "files",
  "progress",
  "workflow",
  "forms",
]);

function parseUrl(value: string): URL | null {
  try {
    return new URL(value.trim());
  } catch {
    return null;
  }
}

function asanaSegments(value: string): string[] | null {
  const url = parseUrl(value);
  if (url === null || url.protocol !== "https:" || !ASANA_HOSTS.has(url.hostname)) return null;
  return url.pathname.split("/").filter((part) => part !== "");
}

/**
 * The project a board URL names. Accepts both Asana URL families:
 * `/0/<project>/board` (also `list`, `overview`, or a task inside the project) and
 * `/1/<workspace>/project/<project>/board/...`.
 */
export function parseBoardUrl(value: string): { readonly projectGid: string } | null {
  const segments = asanaSegments(value);
  if (segments === null) return null;
  if (segments[0] === "0") {
    const project = segments[1];
    return project !== undefined && GID.test(project) ? { projectGid: project } : null;
  }
  if (segments[0] === "1") {
    const at = segments.indexOf("project");
    const project = at === -1 ? undefined : segments[at + 1];
    return project !== undefined && GID.test(project) ? { projectGid: project } : null;
  }
  return null;
}

export type AsanaCardRef = { readonly taskGid: string; readonly projectGid: string | null };

/** The card a pasted URL or bare gid names. The project is known only when the URL carries it. */
export function parseCardRef(value: string): AsanaCardRef | null {
  const trimmed = value.trim();
  if (GID.test(trimmed)) return { taskGid: trimmed, projectGid: null };
  const segments = asanaSegments(trimmed);
  if (segments === null) return null;
  if (segments[0] === "0") {
    const [, project, task] = segments;
    if (project === undefined || task === undefined || !GID.test(task) || VIEW_WORDS.has(task)) {
      return null;
    }
    if (project !== "0" && !GID.test(project)) return null;
    return { taskGid: task, projectGid: project === "0" ? null : project };
  }
  if (segments[0] === "1") {
    const taskAt = segments.indexOf("task");
    const task = taskAt === -1 ? undefined : segments[taskAt + 1];
    if (task === undefined || !GID.test(task)) return null;
    const projectAt = segments.indexOf("project");
    const project = projectAt === -1 ? undefined : segments[projectAt + 1];
    return {
      taskGid: task,
      projectGid: project !== undefined && GID.test(project) ? project : null,
    };
  }
  return null;
}

export const asanaBoardUrl = (projectGid: string) => `https://app.asana.com/0/${projectGid}/board`;

export const asanaCardUrl = (projectGid: string | null, taskGid: string) =>
  `https://app.asana.com/0/${projectGid ?? "0"}/${taskGid}`;

export type SlubLink =
  | { readonly kind: "update-failure" }
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "new"; readonly taskGid: string };

const trimBase = (base: string) => base.replace(/\/+$/, "");

/** A shareable link to a thread, for card notes. Segments are encoded: thread ids can hold `:`. */
export function threadOpenLink(base: string, environmentId: string, threadId: string): string {
  return `${trimBase(base)}/t/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

/** The link that starts a thread from a card. */
export function newFromCardLink(base: string, taskGid: string): string {
  return `${trimBase(base)}/new?card=${encodeURIComponent(taskGid)}`;
}

/** The scheme URL the bounce page and the desktop app both understand. */
export function schemeLink(link: SlubLink): string {
  if (link.kind === "update-failure") return `${SLUB_SCHEME}://update-failure`;
  return link.kind === "thread"
    ? `${SLUB_SCHEME}://t/${encodeURIComponent(link.environmentId)}/${encodeURIComponent(link.threadId)}`
    : `${SLUB_SCHEME}://new?card=${encodeURIComponent(link.taskGid)}`;
}

function decode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

function slubSegments(url: URL, bases: readonly string[]): { parts: string[]; url: URL } | null {
  // `slubcode://t/<env>/<thread>`: the first path segment is the URL host.
  // `t3code:` is what the desktop shell rewrites `slubcode:` to before routing the link.
  if (url.protocol === `${SLUB_SCHEME}:` || url.protocol === "t3code:") {
    return { parts: [url.hostname, ...url.pathname.split("/").filter((p) => p !== "")], url };
  }
  if (url.protocol !== "https:") return null;
  const known = bases.some((base) => parseUrl(base)?.origin === url.origin);
  return known ? { parts: url.pathname.split("/").filter((p) => p !== ""), url } : null;
}

/**
 * What a link opens in the app: a thread (`/t/<environmentId>/<threadId>`) or a new thread from a
 * card (`/new?card=<taskGid>`). Only https links on a known base, and the app's own schemes.
 */
export function parseSlubLink(
  value: string,
  bases: readonly string[] = [DEFAULT_LINK_BASE],
): SlubLink | null {
  const url = parseUrl(value);
  if (url === null) return null;
  if (url.protocol === "https:" && LEGACY_THREAD_ORIGINS.includes(url.origin)) {
    // Older Slub thread links: `/threads/<env>/<thread>`. Dot opens them in place, not a popup.
    const [head, first, second, ...rest] = url.pathname.split("/").filter((p) => p !== "");
    if (head !== "threads" || first === undefined || second === undefined || rest.length > 0)
      return null;
    const environmentId = decode(first);
    const threadId = decode(second);
    return environmentId && threadId ? { kind: "thread", environmentId, threadId } : null;
  }
  const found = slubSegments(url, bases);
  if (found === null) return null;
  const [head, first, second] = found.parts;
  const native = url.protocol === `${SLUB_SCHEME}:` || url.protocol === "t3code:";
  if (head === "update-failure" && found.parts.length === 1 && native)
    return { kind: "update-failure" };
  const hostedAppHandoff =
    native &&
    url.host === "threads" &&
    !url.username &&
    !url.password &&
    /^\/[^/]+\/[^/]+\/?$/.test(url.pathname);
  if (
    (head === "t" || hostedAppHandoff) &&
    first !== undefined &&
    second !== undefined &&
    found.parts.length === 3
  ) {
    const environmentId = decode(first);
    const threadId = decode(second);
    return environmentId && threadId ? { kind: "thread", environmentId, threadId } : null;
  }
  if (head === "new" && found.parts.length === 1) {
    const card = found.url.searchParams.get("card");
    return card !== null && GID.test(card) ? { kind: "new", taskGid: card } : null;
  }
  return null;
}

/** For the desktop shell, which needs a yes/no before it hands a link to the app. */
export const isSlubLink = (value: string, bases?: readonly string[]) =>
  parseSlubLink(value, bases) !== null;
