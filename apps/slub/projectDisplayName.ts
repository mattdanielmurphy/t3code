const ACRONYMS = new Set(["ai", "os", "hq", "ui", "midi", "ps5", "adsr"]);

/** Shows a slug such as `multi-audio` as `Multi Audio`. Names someone already styled stay as typed. */
export function projectDisplayName(name: string): string {
  if (/[A-Z\s.]/.test(name)) return name;
  const words = name.split(/[-_]+/).filter(Boolean);
  if (words.length === 0) return name;
  return words
    .map((word) =>
      ACRONYMS.has(word) ? word.toUpperCase() : word[0]!.toUpperCase() + word.slice(1),
    )
    .join(" ");
}

const titled = new WeakMap<object, object>();

/** Same project with its display title. Cached per source object so atoms keep stable identities. */
export function withProjectDisplayTitle<T extends { readonly title: string }>(project: T): T {
  const cached = titled.get(project);
  if (cached) return cached as T;
  const title = projectDisplayName(project.title);
  const next = title === project.title ? project : { ...project, title };
  titled.set(project, next);
  return next;
}

/** A shell snapshot whose projects carry display titles. */
export function withProjectDisplayTitles<
  S extends { readonly projects: ReadonlyArray<{ readonly title: string }> },
>(snapshot: S | null): S | null {
  if (snapshot === null) return null;
  const cached = titled.get(snapshot.projects);
  if (cached) return { ...snapshot, projects: cached };
  const projects = snapshot.projects.map(withProjectDisplayTitle);
  titled.set(snapshot.projects, projects);
  return { ...snapshot, projects };
}

/** A repository group may include checkouts with different custom names. */
export function sidebarThreadProjectName(
  project: {
    readonly title: string;
    readonly hasCustomTitle?: boolean | undefined;
    readonly isScratch?: boolean | undefined;
  },
  groupName: string,
): string {
  return project.hasCustomTitle && !project.isScratch
    ? projectDisplayName(project.title)
    : groupName;
}
