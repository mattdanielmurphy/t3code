// The rest of a message, carried to the draft a #project block was opened in. It stays out of the
// text being typed and joins the draft's first send the way a routed block's context does.
import { withContext } from "./projectTags";

export interface CarriedContext {
  readonly text: string;
  /** Whether its banner shows the whole text. Not stored. */
  readonly expanded: boolean;
}

const STORAGE_KEY = "slub.carriedContext.v1";
const listeners = new Set<() => void>();
let entries: Map<string, CarriedContext> | null = null;

function load(): Map<string, CarriedContext> {
  if (entries) return entries;
  entries = new Map();
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}");
    if (typeof stored === "object" && stored !== null) {
      for (const [key, text] of Object.entries(stored)) {
        if (typeof text === "string" && text) entries.set(key, { text, expanded: false });
      }
    }
  } catch {
    // A draft without its carried context still sends; unreadable storage is not worth an error.
  }
  return entries;
}

function commit(next: Map<string, CarriedContext>) {
  entries = next;
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...next].map(([key, value]) => [key, value.text]))),
    );
  } catch {
    // Storage can be full or blocked; the context still lives for this session.
  }
  for (const listener of listeners) listener();
}

export function subscribeCarriedContext(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readCarriedContext(draftKey: string): CarriedContext | null {
  return load().get(draftKey) ?? null;
}

/** `liveDraftKeys` drops what was carried to drafts that no longer exist. */
export function setCarriedContext(
  draftKey: string,
  text: string,
  liveDraftKeys?: ReadonlySet<string>,
): void {
  const next = new Map(
    [...load()].filter(([key]) => key !== draftKey && (liveDraftKeys?.has(key) ?? true)),
  );
  if (text) next.set(draftKey, { text, expanded: false });
  commit(next);
}

export function clearCarriedContext(draftKey: string): void {
  if (!load().has(draftKey)) return;
  const next = new Map(load());
  next.delete(draftKey);
  commit(next);
}

export function toggleCarriedContext(draftKey: string): void {
  const current = load().get(draftKey);
  if (!current) return;
  commit(new Map(load()).set(draftKey, { ...current, expanded: !current.expanded }));
}

/** Adds what was carried to this draft to the part of a send plan that goes to its own thread. */
export function carryIntoSendPlan<T extends { readonly text: string }>(
  plan: ReadonlyArray<T>,
  carried: CarriedContext | null,
): T[] {
  return plan.map((component, index) =>
    index === 0 && carried
      ? { ...component, text: withContext(component.text, carried.text).trimStart() }
      : component,
  );
}

export function resetCarriedContextForTests(): void {
  entries = null;
}
