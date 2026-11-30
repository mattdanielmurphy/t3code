import type { RememberedTimelinePosition } from "../web/src/components/chat/timelineScrollAnchoring";

export const timelinePositions = new Map<string, RememberedTimelinePosition>();

export function serializeTimelinePositions(positions = timelinePositions) {
  return JSON.stringify([...positions].slice(-20), (_key, value: unknown) => {
    if (value instanceof Set) return { set: [...value] };
    if (value instanceof Map) return { map: [...value] };
    return value;
  });
}

export function hydrateTimelinePositions(serialized: string, positions = timelinePositions) {
  try {
    const entries: unknown = JSON.parse(serialized, (_key, value) => {
      if (value && typeof value === "object" && Array.isArray(value.set)) return new Set(value.set);
      if (value && typeof value === "object" && Array.isArray(value.map)) return new Map(value.map);
      return value;
    });
    if (!Array.isArray(entries)) return;
    for (const entry of entries.slice(-20)) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, position] = entry;
      if (typeof key !== "string" || !position || typeof position !== "object") continue;
      if (
        typeof position.rowId !== "string" ||
        !Number.isFinite(position.offsetWithinRow) ||
        !Number.isFinite(position.scrollOffset) ||
        typeof position.atEnd !== "boolean"
      )
        continue;
      const d = position.disclosures;
      if (
        d &&
        (!(d.runs instanceof Set) ||
          !(d.workGroups instanceof Set) ||
          !(d.attempts instanceof Set) ||
          !(d.workGroupState?.scrollPositions instanceof Map) ||
          !(d.workGroupState?.expandedEntries instanceof Set))
      )
        continue;
      positions.set(key, position);
    }
  } catch {
    // An interrupted write or an older format must not prevent startup.
  }
}
